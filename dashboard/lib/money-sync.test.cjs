const assert = require('node:assert/strict');
const { test } = require('node:test');
const { addEntry, InvalidMoneyPayload, MoneyConflict, parseEntry, readMoney } = require('./money-sync.ts');

const draft = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', date: '2026-12-29',
  category: ' Fictional Food ', amount: '1.01', kind: 'expense', name: ' Fictional Café ',
};
const entry = parseEntry(draft);
const mobileRow = { id: 'mobile', date_key: '2026-12-29', category: 'Salary', satang: 325, kind: 'income' };
const empty = '{"entries":[],"monthlyLimits":[]}';

function fixture(payload = empty) {
  const state = { revision: 1, payload };
  const receipts = new Map();
  return {
    pushes: 0,
    async read() { return { ...state }; },
    async receipt(id) { return receipts.get(id) ?? null; },
    async push(base, id, value) {
      this.pushes++;
      if (base !== state.revision) return 0;
      state.payload = value;
      state.revision++;
      receipts.set(id, state.revision);
      return state.revision;
    },
  };
}

test('writes mobile schema and preserves unknown JSON values and monthly limits alongside a concurrent edit', async () => {
  const remote = fixture('{"entries":[],"monthlyLimits":[{"month_key":"2026-12","satang":20099}],"future":{"large":90071992547409931234,"text":"a\\u0000b"}}');
  const push = remote.push.bind(remote);
  remote.push = async (base, id, payload) => {
    remote.push = push;
    const previous = await remote.read();
    assert.equal(await push(base, 'mobile-op', previous.payload.replace('"entries":[]', `"entries":[${JSON.stringify(mobileRow)}]`)), 2);
    return push(base, id, payload);
  };
  await addEntry(remote, entry);
  const final = await remote.read();
  assert.equal(final.revision, 3);
  assert.match(final.payload, /"large":90071992547409931234/);
  const decoded = JSON.parse(final.payload);
  assert.deepEqual(decoded.monthlyLimits, [{ month_key: '2026-12', satang: 20099 }]);
  assert.equal(decoded.future.text, 'a\0b');
  assert.deepEqual(decoded.entries, [mobileRow, {
    id: draft.id, date_key: draft.date, category: 'Fictional Food',
    satang: 101, kind: 'expense', name: 'Fictional Café',
  }]);
});

test('retry after transport failure applies once and a receipt still settles the draft after mobile deletes it', async () => {
  const remote = fixture();
  const push = remote.push.bind(remote);
  remote.push = async (base, id, payload) => {
    assert.equal(await push(base, id, payload), 2);
    throw new Error('Fictional connection dropped after commit');
  };
  await assert.rejects(addEntry(remote, entry), /connection dropped/);
  await addEntry(remote, entry);
  assert.equal(remote.pushes, 1);
  assert.equal(await push(2, 'mobile-delete', empty), 3);
  await addEntry(remote, entry);
  assert.equal(remote.pushes, 2);
  assert.deepEqual((await readMoney(remote)).entries, []);
});

test('unavailable and malformed data are distinguishable from a genuinely empty cloud copy', async () => {
  const remote = fixture();
  remote.read = async () => { throw new Error('Fictional backend unavailable'); };
  await assert.rejects(addEntry(remote, entry), /backend unavailable/);
  remote.read = async () => ({ revision: 2, payload: '{"entries":[]}' });
  await assert.rejects(addEntry(remote, entry), InvalidMoneyPayload);
  assert.equal(remote.pushes, 0);
  remote.read = async () => null;
  assert.deepEqual(await readMoney(remote), { revision: 0, entries: [], payload: empty });
});

test('a persistent conflict leaves the submitted entry available for safe retry', async () => {
  const remote = fixture();
  const push = remote.push.bind(remote);
  remote.push = async () => 0;
  await assert.rejects(addEntry(remote, entry), MoneyConflict);
  remote.push = push;
  await addEntry(remote, entry);
  assert.equal((await readMoney(remote)).entries[0].id, draft.id);
});

test('calculation and validation share the mobile date, kind, amount and name constraints', () => {
  assert.throws(() => parseEntry({ ...draft, date: '2026-02-29' }), /date/);
  assert.throws(() => parseEntry({ ...draft, amount: '1.001' }), /decimal/);
  assert.throws(() => parseEntry({ ...draft, category: ' ' }), /category/);
  const income = parseEntry({ ...draft, kind: 'income', amount: '12,30' });
  assert.equal(income.satang, 1230);
  assert.equal(income.name, undefined);
});
