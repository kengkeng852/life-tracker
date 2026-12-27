const assert = require('node:assert/strict');
const { test } = require('node:test');

const { canStartMoreSwipe, isMoreSwipe } = require('./more-swipe.ts');

test('reserves the outside edge for Back and enables More only on main screens', () => {
  for (const path of ['/', '/planner', '/nutrition', '/money']) {
    assert.equal(canStartMoreSwipe(path, 0), false);
    assert.equal(canStartMoreSwipe(path, 22), false);
    assert.equal(canStartMoreSwipe(path, 23), true);
    assert.equal(canStartMoreSwipe(path, 94), true);
    assert.equal(canStartMoreSwipe(path, 95), false);
  }
  for (const path of ['/planner/all-tasks', '/backup', '/notes', '/notes/edit']) {
    assert.equal(canStartMoreSwipe(path, 48), false);
  }
});

test('requires a deliberate rightward swipe and ignores vertical movement', () => {
  assert.equal(isMoreSwipe(16, 0, 16), false);
  assert.equal(isMoreSwipe(17, -8, 16), true);
  assert.equal(isMoreSwipe(17, 9, 16), false);
  assert.equal(isMoreSwipe(75, 0), false);
  assert.equal(isMoreSwipe(76, -34), true);
  assert.equal(isMoreSwipe(100, 35), false);
  assert.equal(isMoreSwipe(-100, 0), false);
});
