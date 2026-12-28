const assert = require('node:assert/strict');
const { test } = require('node:test');

const { estimateMaintenance, suggestPresetSplit } = require('./maintenance-estimate.ts');
const { defaultTargets } = require('./targets.ts');

const body = { age: 37, heightCm: 172, weightKg: 74 };
const activityCases = [
  ['inactive', 2514, 2176], ['low', 2714, 2350], ['active', 2903, 2489], ['veryActive', 3180, 2742],
];

test('matches the eight published adult energy equations using fictional inputs', () => {
  for (const [activity, male, female] of activityCases) {
    assert.equal(estimateMaintenance({ ...body, sex: 'male', activity }), male);
    assert.equal(estimateMaintenance({ ...body, sex: 'female', activity }), female);
  }
});

test('rejects unsupported adult inputs and implausible estimates', () => {
  const input = { ...body, sex: 'female', activity: 'inactive' };
  for (const change of [
    { age: 18 }, { age: 121 }, { age: 19.5 }, { heightCm: 0 }, { heightCm: 251 },
    { weightKg: NaN }, { weightKg: 351 }, { sex: null }, { activity: null },
    { age: 120, heightCm: 100, weightKg: 30 },
  ]) assert.throws(() => estimateMaintenance({ ...input, ...change }), RangeError);
});

test('balances preset calories across the requested week while retaining their existing gaps', () => {
  const split = suggestPresetSplit(2500, defaultTargets, 3, 2);
  assert.equal(split.restDays, 2);
  assert.deepEqual([split.targets.rest[0], split.targets.weights[0], split.targets.cardio[0]], [2329, 2629, 2479]);
  const [rest, weights, cardio] = [split.targets.rest[0], split.targets.weights[0], split.targets.cardio[0]];
  assert.ok(Math.abs((rest * 2 + weights * 3 + cardio * 2) / 7 - 2500) <= 0.5);
  assert.deepEqual(suggestPresetSplit(2400, defaultTargets, 0, 0).targets.rest, [2400, 120, 300, 80]);
  assert.equal(suggestPresetSplit(2400, defaultTargets, 7, 0).targets.weights[0], 2400);
  assert.equal(suggestPresetSplit(2400, defaultTargets, 0, 7).targets.cardio[0], 2400);
});

test('rejects missing, fractional or excessive days and unsafe suggested preset values', () => {
  for (const [weights, cardio] of [[NaN, 1], [3, NaN], [-1, 2], [1.5, 0], [4, 4], [8, 0]]) {
    assert.throws(() => suggestPresetSplit(2300, defaultTargets, weights, cardio), /0 to 7/);
  }
  assert.throws(() => suggestPresetSplit(2300, { ...defaultTargets, rest: [NaN, 120, 230, 65] }, 3, 0), /energy targets/);
  assert.throws(() => suggestPresetSplit(2300, { ...defaultTargets, weights: [9000, 120, 230, 65] }, 7, 0), /calorie differences/);
});
