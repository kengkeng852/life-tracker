const assert = require('node:assert/strict');
const { Buffer } = require('node:buffer');
const { createServer } = require('node:http');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { createHmac } = require('node:crypto');
const { chromium } = require('playwright-core');
const { initializeAssistantLedger } = require('../lib/assistant-ledger.ts');

const dashboard = dirname(require.resolve('../package.json'));
const users = {
  owner: { id: '11111111-1111-4111-8111-111111111111', email: 'owner@demo.invalid' },
  denied: { id: '22222222-2222-4222-8222-222222222222', email: 'other@demo.invalid' },
};
const exp = () => Math.floor(Date.now() / 1000) + 999;
const tokens = new Map();
function session(user) {
  const encode = (segment) => Buffer.from(JSON.stringify(segment)).toString('base64url');
  const raw = [encode({ alg: 'HS256', typ: 'JWT' }), encode({ sub: user.id, exp: exp(), role: 'authenticated' })].join('.');
  const b64 = createHmac('sha256', 'fixture-only-key').update(raw).digest('base64url');
  const access_token = raw + '.' + b64;
  tokens.set(access_token, user);
  return { access_token, refresh_token: 'fixture-only-refresh', expires_in: 999, token_type: 'bearer', user };
}
const fixture = {
  revision: 1,
  payload: JSON.stringify({
    entries: [
      { id: 'food1', date_key: '2026-12-27', satang: 10, category: 'Food', kind: 'expense', name: 'Fictional lunch' },
      { id: 'food2', date_key: '2026-12-28', satang: 20, category: 'Food', kind: 'expense', name: 'Fictional dinner' },
      { id: 'income', date_key: '2026-12-29', satang: 100, category: 'Salary', kind: 'income' },
    ],
    monthlyLimits: [],
  }),
  reads: 0, pushes: 0, readFailure: false, logouts: 0, logoutFailure: false,
};
const receipts = new Map();
const explanations = [];
const backend = createServer(async (req, res) => {
  function json(data, code = 200) {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  }
  let payload = '';
  for await (const part of req) payload += part;
  const body = payload ? JSON.parse(payload) : {};
  const path = req.url.split('?')[0];
  if (path === '/mock-openai') {
    explanations.push(body);
    return json({ status: 'completed', output: [{ type: 'message', role: 'assistant', content: [
      { type: 'output_text', text: 'Sample explanation of selected totals.' },
    ] }], usage: { input_tokens: 133, output_tokens: 30 } });
  }
  const user = tokens.get(req.headers.authorization?.slice(7));
  if (path === '/auth/v1/token') {
    const login = Object.values(users).find((record) => record.email === body.email);
    return login && body.password === 'sample-only-password' ? json(session(login)) : json({ message: 'Invalid login' }, 400);
  }
  if (path === '/auth/v1/user') return user ? json(user) : json({ message: 'Invalid session' }, 401);
  if (path === '/auth/v1/logout') {
    fixture.logouts++;
    return fixture.logoutFailure ? json({ message: 'Fictional Auth outage' }, 503) : json({});
  }
  if (path === '/rest/v1/rpc/kengy_is_sync_owner') return json(user === users.owner);
  if (user !== users.owner) return json({ message: 'Denied', code: '42501' }, 403);
  if (path === '/rest/v1/kengy_sync_sections') {
    fixture.reads++;
    return fixture.readFailure ? json({ message: 'Fixture connection interrupted', code: '57014' }, 500)
      : json([{ revision: fixture.revision, payload: fixture.payload }]);
  }
  if (path === '/rest/v1/rpc/kengy_money_operation_receipt') return json(receipts.get(body.p_operation_id) ?? null);
  if (path === '/rest/v1/rpc/kengy_push_section') {
    assert.equal(body.p_section, 'money');
    fixture.pushes++;
    if (fixture.revision !== body.p_base_revision) return json(0);
    fixture.payload = body.p_payload;
    fixture.revision++;
    receipts.set(body.p_operation_id, fixture.revision);
    return json(fixture.revision);
  }
  return json({ message: 'Unknown fixture route ' + path }, 404);
});

async function main() {
  const ledgerDirectory = mkdtempSync(join(tmpdir(), 'kengy-assistant-browser-'));
  const ledger = join(ledgerDirectory, 'usage.sqlite');
  initializeAssistantLedger(ledger);
  await new Promise((done) => backend.listen(0, '127.0.0.1', done));
  const next = spawn(process.execPath, ['--require', require.resolve('./mock-assistant.cjs'), 'node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '0'], {
    cwd: dashboard, stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      ...process.env, SUPABASE_URL: 'http://127.0.0.1:' + backend.address().port, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
      KENGY_ASSISTANT_ENABLED: 'true', KENGY_ASSISTANT_LEDGER: ledger, OPENAI_API_KEY: 'fixture-only-openai-key',
    },
  });
  let browser;
  try {
    const origin = await new Promise((done, fail) => {
      let output = '';
      next.stdout.on('data', (chunk) => {
        process.stdout.write(chunk);
        output += chunk;
        const local = output.match(/Local:\s+(http:\/\/127\.0\.0\.1:\d+)/);
        if (local && output.includes('Ready')) done(local[1]);
      });
      next.once('error', fail);
      next.once('exit', (code) => fail(new Error('Next exited ' + code)));
    });
    browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1365, height: 1050 } });
    const heading = (name) => page.getByRole('heading', { name, exact: true }).waitFor();
    async function go(path) {
      const response = await page.goto(origin + path);
      assert.match(response.headers()['cache-control'], /private.*no-store/);
      assert.match(response.headers()['x-robots-tag'], /noindex/);
    }
    async function login(email) {
      await page.getByLabel('Email').fill(email);
      await page.getByLabel('Password').fill('sample-only-password');
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    }

    await go('/');
    await heading('Sign in to Kengy');
    assert.equal(fixture.reads, 0);
    const apiHeaders = { Origin: origin, 'Content-Type': 'application/json' };
    const explanationRoute = origin + '/api/money/explain';
    const signedOutExplanation = await page.request.post(explanationRoute, { headers: apiHeaders, data: {} });
    assert.equal(signedOutExplanation.status(), 401);
    const direct = await fetch(origin + '/api/money', { method: 'POST', headers: apiHeaders, body: '{}' });
    assert.equal(direct.status, 401);
    assert.match(direct.headers.get('cache-control'), /private.*no-store/);
    const crossOrigin = await fetch(origin + '/api/money', {
      method: 'POST', headers: { ...apiHeaders, Origin: 'https://fixture.invalid' }, body: '{}',
    });
    assert.equal(crossOrigin.status, 403);
    await login(users.denied.email);
    await heading('Owner access required');
    const forbidden = await page.request.post(origin + '/api/money', { headers: apiHeaders, data: {} });
    assert.equal(forbidden.status(), 403);
    const deniedExplanation = await page.request.post(explanationRoute, { headers: apiHeaders, data: {} });
    assert.equal(deniedExplanation.status(), 403);
    assert.equal(fixture.reads, 0);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await heading('Sign in to Kengy');
    console.log('PASS signed-out and non-owner route states and authorization');

    await login(users.owner.email);
    await heading('Money');
    const cookies = await page.context().cookies();
    assert.ok(cookies.some((cookie) => /^kengy-dashboard/.test(cookie.name) && cookie.httpOnly && cookie.secure));
    assert.equal(await page.evaluate(() => document.cookie), '');
    await go('/?start=2026-12-27&end=2026-12-29&category=Food');
    await heading('Money');
    assert.match(await page.getByRole('region', { name: 'Money totals' }).textContent(), /−฿0\.30.*฿0\.00.*฿0\.30/);
    assert.equal(await page.getByText('Fictional dinner', { exact: true }).count(), 1);
    assert.equal(await page.getByRole('region', { name: 'Transactions' }).getByText('Salary', { exact: true }).count(), 0);
    console.log('PASS owner cookie security, privacy headers and exact rendered filters');

    const totals = page.getByRole('region', { name: 'Money totals' });
    const originalTotals = await totals.textContent();
    const explanation = page.getByRole('region', { name: 'Explain these totals' });
    const confirm = explanation.getByRole('button', { name: 'Confirm and explain' });
    assert.equal(await confirm.isVisible(), false);
    await explanation.getByRole('button', { name: 'Preview data' }).click();
    const preview = await explanation.locator('pre').textContent();
    assert.deepEqual(JSON.parse(preview), {
      from: '2026-12-27', through: '2026-12-29', unit: 'THB satang (100 satang = 1 baht)',
      income: '0', spending: '30', net: '-30', transactionCount: 2,
    });
    assert.equal(explanations.length, 0);
    const confirmationRequest = page.waitForRequest(explanationRoute);
    await confirm.click();
    const confirmation = (await confirmationRequest).postDataJSON();
    await explanation.getByRole('status').getByText('Sample explanation of selected totals.').waitFor();
    assert.equal(await totals.textContent(), originalTotals);
    assert.equal(explanations.length, 1);
    assert.equal(explanations[0].input, preview);
    assert.doesNotMatch(JSON.stringify(explanations[0]), /Food|Fictional|food1|food2/);
    const duplicate = await page.request.post(explanationRoute, { headers: apiHeaders, data: confirmation });
    assert.equal(duplicate.status(), 409);
    assert.match((await duplicate.json()).message, /already submitted/);
    const crossOriginExplanation = await page.request.post(explanationRoute, {
      headers: { ...apiHeaders, Origin: 'https://fixture.invalid' }, data: confirmation,
    });
    assert.equal(crossOriginExplanation.status(), 403);
    await page.reload();
    await explanation.getByRole('button', { name: 'Preview data' }).click();
    fixture.revision++;
    await confirm.click();
    await explanation.getByRole('alert').getByText(/preview expired or Money changed/).waitFor();
    assert.equal(explanations.length, 1);
    console.log('PASS owner explanation consent, exact outbound aggregate, unchanged totals, duplicate and stale protection');

    fixture.readFailure = true;
    await go('/');
    await heading('Money is unavailable');
    fixture.readFailure = false;
    await go('/?start=2026-12-27&end=2026-12-29&category=Food');
    await heading('Money');
    const date = page.getByRole('group', { name: 'Transaction details' }).getByLabel('Date', { exact: true });
    const category = page.getByRole('group', { name: 'Transaction details' }).getByLabel('Category');
    await date.fill('2026-12-29');
    await category.fill('Food');
    await page.getByLabel('Expense name').fill('Web fixture');
    await page.getByLabel('Amount (THB)').fill('1.07');

    const submissions = [];
    await page.route('**/api/money', async (route) => {
      submissions.push(route.request().postDataJSON());
      if (submissions.length !== 1) return route.continue();
      assert.equal((await route.fetch()).status(), 200);
      return route.abort('failed');
    });
    await page.getByRole('button', { name: 'Save entry', exact: true }).click();
    await page.getByRole('alert').getByText(/could not be confirmed/).waitFor();
    assert.equal(await page.getByLabel('Amount (THB)').inputValue(), '1.07');
    assert.equal(await page.getByLabel('Amount (THB)').isDisabled(), true);
    const savedRangeUrl = page.url();
    await page.getByRole('link', { name: 'Day', exact: true }).click();
    assert.equal(page.url(), savedRangeUrl);
    assert.equal(await page.getByLabel('Amount (THB)').inputValue(), '1.07');
    await page.getByRole('button', { name: 'Apply filters' }).click();
    await page.getByText('Confirm the pending entry before leaving this report.').waitFor();
    assert.equal(page.url(), savedRangeUrl);
    await page.getByRole('link', { name: 'Kengy', exact: true }).click();
    const cancelledDialogs = [];
    page.once('dialog', async (dialog) => {
      cancelledDialogs.push([dialog.type(), dialog.message()]);
      await dialog.dismiss();
    });
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    assert.deepEqual(cancelledDialogs.map(([type]) => type), ['confirm']);
    assert.match(cancelledDialogs[0][1], /might have been saved.*lose the ability to retry/i);
    assert.equal(page.url(), savedRangeUrl);
    assert.equal(await page.getByRole('button', { name: 'Retry this entry' }).count(), 1);
    await page.getByRole('button', { name: 'Retry this entry' }).click();
    await page.getByRole('status').getByText(/Entry saved/).waitFor();
    await page.getByText('Web fixture', { exact: true }).waitFor();
    assert.deepEqual(submissions[0], submissions[1]);
    assert.equal(fixture.pushes, 1);
    assert.equal(JSON.parse(fixture.payload).entries.at(-1).satang, 107);
    assert.equal(await page.getByLabel('Amount (THB)').inputValue(), '');
    console.log('PASS backend transport error and browser lost-ack retry across attempted report navigation');

    await go('/?period=Week&anchor=2026-12-29');
    const filters = page.getByRole('region', { name: 'Report filters' });
    await filters.getByLabel('Category').selectOption('Food');
    await filters.getByRole('button', { name: 'Apply filters' }).click();
    assert.equal(await filters.getByRole('link', { name: 'Week', exact: true }).getAttribute('aria-current'), 'true');
    assert.equal(await filters.getByRole('link', { name: 'Previous period' }).count(), 1);
    assert.equal(await filters.getByRole('link', { name: 'Next period' }).count(), 1);
    assert.equal(new URL(page.url()).searchParams.get('anchor'), '2026-12-29');
    await filters.getByLabel('From').fill('2027-01-04');
    await filters.getByRole('button', { name: 'Apply filters' }).click();
    await filters.getByRole('alert').getByText(/valid date range/).waitFor();
    assert.equal(await filters.getByLabel('From').inputValue(), '2026-12-28');
    assert.equal(await filters.getByRole('link', { name: 'Previous period' }).count(), 1);
    console.log('PASS category-only Week filtering and invalid range fallback preserve period navigation');

    await page.unroute('**/api/money');
    const uncommitted = [];
    let failBeforeCommit = true;
    let releaseInterruptedRequest;
    const interruptedRequest = new Promise((resolve) => { releaseInterruptedRequest = resolve; });
    await page.route('**/api/money', async (route) => {
      uncommitted.push(route.request().postDataJSON());
      if (!failBeforeCommit) return route.continue();
      await interruptedRequest;
      return route.abort('failed');
    });
    await date.fill('2026-12-29');
    await category.fill('Food');
    await page.getByLabel('Expense name').fill('Save after reconnecting');
    await page.getByLabel('Amount (THB)').fill('0.03');
    const beforeUncommitted = fixture.pushes;
    const uncommittedUrl = page.url();
    await page.getByRole('button', { name: 'Save entry', exact: true }).click();
    await page.getByRole('button', { name: 'Saving…' }).waitFor();
    await filters.getByRole('link', { name: 'Next period' }).click();
    await page.getByText('Confirm the pending entry before leaving this report.').waitFor();
    assert.equal(page.url(), uncommittedUrl);
    releaseInterruptedRequest();
    await page.getByText(/could not be confirmed/).waitFor();
    await filters.getByRole('button', { name: 'Apply filters' }).click();
    assert.equal(page.url(), uncommittedUrl);
    assert.equal(await page.getByLabel('Amount (THB)').inputValue(), '0.03');
    assert.equal(fixture.pushes, beforeUncommitted);
    failBeforeCommit = false;
    await page.getByRole('button', { name: 'Retry this entry' }).click();
    await page.getByRole('status').getByText(/Entry saved/).waitFor();
    assert.deepEqual(uncommitted[0], uncommitted[1]);
    assert.equal(fixture.pushes, beforeUncommitted + 1);
    assert.equal(await page.getByLabel('Amount (THB)').inputValue(), '');
    assert.equal(await page.getByText('Confirm the pending entry before leaving this report.').count(), 0);

    await filters.getByRole('link', { name: 'Previous period' }).click();
    assert.notEqual(page.url(), uncommittedUrl);
    console.log('PASS interrupted request preserves its exact uncommitted draft and re-enables navigation on save');

    await page.getByLabel('Type').selectOption('income');
    assert.equal(await page.getByLabel('Expense name').count(), 0);
    await date.fill('2026-12-29');
    await category.fill('Food');
    await page.getByLabel('Amount (THB)').fill('1.111');
    await page.getByRole('button', { name: 'Save entry', exact: true }).click();
    await page.getByRole('alert').getByText(/two decimal places/).waitFor();
    assert.equal(await page.getByLabel('Amount (THB)').inputValue(), '1.111');
    await page.getByLabel('Amount (THB)').fill('2.09');
    await page.getByRole('button', { name: 'Save entry', exact: true }).click();
    await page.getByRole('status').getByText(/Entry saved/).waitFor();
    assert.equal(JSON.parse(fixture.payload).entries.at(-1).satang, 209);
    assert.equal(JSON.parse(fixture.payload).entries.at(-1).kind, 'income');
    console.log('PASS income submission and correction of an invalid draft');

    await page.setViewportSize({ width: 320, height: 760 });
    await page.emulateMedia({ colorScheme: 'dark' });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    console.log('PASS Graphite at 320px without page overflow');

    await page.unroute('**/api/money');
    await page.route('**/api/money', (route) => route.abort('failed'));
    await date.fill('2026-12-29');
    await category.fill('Food');
    await page.getByLabel('Amount (THB)').fill('0.30');
    await page.getByRole('button', { name: 'Save entry', exact: true }).click();
    await page.getByRole('button', { name: 'Retry this entry', exact: true }).waitFor();
    fixture.logoutFailure = true;
    const confirmedDialogs = [];
    page.on('dialog', async (dialog) => {
      confirmedDialogs.push(dialog.type());
      if (dialog.type() === 'confirm') await dialog.accept();
      else await dialog.dismiss();
    });
    const previousLogouts = fixture.logouts;
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await heading('Sign in to Kengy');
    assert.deepEqual(confirmedDialogs, ['confirm']);
    assert.ok(fixture.logouts > previousLogouts);
    assert.equal((await page.context().cookies()).some(({ name }) => /^kengy-dashboard/.test(name)), false);
    assert.equal(await page.getByRole('button', { name: 'Retry this entry', exact: true }).count(), 0);
    console.log('PASS confirmed sign-out discards unresolved draft and clears cookies during an Auth outage');
  } finally {
    await browser?.close();
    next.kill();
    backend.close();
    rmSync(ledgerDirectory, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
