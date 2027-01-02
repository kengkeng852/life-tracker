const { execFileSync } = require('node:child_process');
const { test } = require('node:test');

test('day options and date changes reject the skipped local day in Apia', () => {
  execFileSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const { availableLocalDays, changeLocalDatePart, parseLocalDate } = require(process.argv[1]);
    assert.ok(parseLocalDate('2011-12-29'));
    assert.equal(parseLocalDate('2011-12-30'), null);
    assert.ok(parseLocalDate('2011-12-31'));
    assert.deepEqual(availableLocalDays(2011, 11), [...Array.from({ length: 29 }, (_, index) => index + 1), 31]);
    const december = { year: 2011, month: 11, day: 29 };
    assert.equal(changeLocalDatePart(december, 'day', 30), null);
    assert.equal(changeLocalDatePart(december, 'day', 31), '2011-12-31');
    assert.equal(changeLocalDatePart({ year: 2011, month: 10, day: 30 }, 'month', 11), '2011-12-29');
    assert.equal(changeLocalDatePart({ year: 2010, month: 11, day: 30 }, 'year', 2011), '2011-12-29');
  `, require.resolve('./local-date.ts')], { env: { ...process.env, TZ: 'Pacific/Apia' } });
});
