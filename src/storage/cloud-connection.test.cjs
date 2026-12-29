const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkCloudConnection, hasCloudConfig } = require('./cloud-connection.ts');

test('cloud check is opt-in, sends no records and accepts only the Kengy response', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json('kengy-ready'));
  delete process.env.EXPO_PUBLIC_SUPABASE_URL;
  assert.equal(hasCloudConfig(), false);
  assert.equal(await checkCloudConnection(), false);
  assert.equal(request.mock.callCount(), 0);
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.invalid';
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'test';
  assert.equal(await checkCloudConnection(), true);
  const [url, options] = request.mock.calls[0].arguments;
  assert.equal(url, 'https://example.invalid/rest/v1/rpc/kengy_status');
  assert.equal(options.body, undefined);
  assert.deepEqual(options.headers, { apikey: 'test' });
  request.mock.mockImplementation(async () => Response.json('wrong'));
  assert.equal(await checkCloudConnection(), false);
  request.mock.mockImplementation(async () => { throw Error('offline'); });
  assert.equal(await checkCloudConnection(), false);
});
