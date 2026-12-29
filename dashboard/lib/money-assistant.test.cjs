const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { moneyReport } = require('./money-report.ts');
const {
  aggregateInput, assistantConfig, assistantPreview, matchesPreview, parseConfirmation,
  requestCeilingMicros, requestExplanation,
} = require('./money-assistant.ts');
const { initializeAssistantLedger, monthlyCapMicros, reserveExplanation, settleExplanation } = require('./assistant-ledger.ts');

const selection = { start: '2026-12-27', end: '2026-12-29', category: 'Private category' };
const entries = [
  { id: 'one', dateKey: '2026-12-28', category: selection.category, name: 'Private transaction', kind: 'expense', satang: 30 },
  { id: 'two', dateKey: '2026-12-29', category: selection.category, kind: 'income', satang: 99 },
  { id: 'outside', dateKey: '2026-12-30', category: selection.category, kind: 'income', satang: 999 },
  { id: 'other', dateKey: '2026-12-29', category: 'Another private category', kind: 'expense', satang: 5 },
];
const fixtureKey = 'fixture-only-key';
const input = aggregateInput(selection, moneyReport(entries, selection));

test('the fixed OpenAI request sends exactly the filtered aggregate preview', async () => {
  assert.equal(assistantConfig({ OPENAI_API_KEY: fixtureKey }), null);
  assert.deepEqual(JSON.parse(input), {
    from: '2026-12-27', through: '2026-12-29', unit: 'THB satang (100 satang = 1 baht)',
    income: '99', spending: '30', net: '69', transactionCount: 2,
  });
  let sends = 0;
  const result = await requestExplanation(fixtureKey, input, async (url, options) => {
    sends++;
    assert.equal(url, 'https://api.openai.com/v1/responses');
    const request = JSON.parse(options.body);
    assert.equal(request.input, input);
    assert.equal(request.model, 'gpt-6-luna');
    assert.equal(request.max_output_tokens, 512);
    assert.equal(request.store, false);
    assert.doesNotMatch(options.body, /Private transaction|Private category|Another private category/);
    return Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant', content: [
      { type: 'output_text', text: 'The selected records had a 0.69 baht surplus.' },
    ] }], usage: { input_tokens: 171, output_tokens: 24 } });
  });
  assert.equal(sends, 1);
  assert.equal(result.explanation, 'The selected records had a 0.69 baht surplus.');
  assert.ok(result.charged > 0 && result.charged < requestCeilingMicros);
  await assert.rejects(requestExplanation(fixtureKey, input, async () => Response.json({ status: 'incomplete' })), /incomplete/);
  await assert.rejects(requestExplanation(fixtureKey, 'x'.repeat(1024), async () => assert.fail('provider called')), /too large/);
});

test('confirmation binds the selection, summary and snapshot with an expiry', () => {
  const issued = assistantPreview(fixtureKey, selection, 3, input);
  const confirmation = parseConfirmation(JSON.parse(JSON.stringify(issued)));
  assert.ok(confirmation);
  assert.equal(matchesPreview(fixtureKey, confirmation, 3, input), true);
  assert.equal(parseConfirmation({ ...issued, prompt: 'custom instructions' }), null);
  assert.equal(matchesPreview(fixtureKey, { ...confirmation, selection: { ...selection, category: 'Changed' } }, 3, input), false);
  assert.equal(matchesPreview(fixtureKey, confirmation, 4, input), false);
  assert.equal(matchesPreview(fixtureKey, confirmation, 3, input + ' '), false);
  assert.equal(matchesPreview(fixtureKey, confirmation, 3, input, confirmation.expires), false);
});

test('durable reservations stop duplicates and over-budget calls across connections and UTC months', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'kengy-assistant-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const ledger = join(directory, 'usage.sqlite');
  const december = new Date('2026-12-31T23:59:59Z');
  const january = new Date('2027-01-01T00:00:00Z');
  assert.throws(() => reserveExplanation(ledger, 'missing', december), /ENOENT/);
  initializeAssistantLedger(ledger);
  assert.throws(() => initializeAssistantLedger(ledger), /EEXIST/);
  for (let i = 0; i < Math.floor(monthlyCapMicros / requestCeilingMicros); i++) {
    assert.equal(reserveExplanation(ledger, `december-${i}`, december), 'reserved');
  }
  assert.equal(reserveExplanation(ledger, 'december-0', december), 'duplicate');
  assert.equal(reserveExplanation(ledger, 'over-cap', december), 'limit');
  settleExplanation(ledger, 'december-0', 10);
  assert.equal(reserveExplanation(ledger, 'new-december', december), 'reserved');
  assert.equal(reserveExplanation(ledger, 'over-cap', december), 'limit');
  assert.equal(reserveExplanation(ledger, 'december-1', january), 'duplicate');
  assert.equal(reserveExplanation(ledger, 'new-january', january), 'reserved');
});
