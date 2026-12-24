const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');

const { presetHabits } = require('./checkIns.ts');
const { palettes } = require('./palette.ts');

// Run the actual component with React elements and lightweight native view doubles.
// Each render supplies a new panel, and the test follows the rendered press handlers.
const native = {
  KeyboardAvoidingView: 'KeyboardAvoidingView',
  Modal: 'Modal',
  Platform: { OS: 'ios' },
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  StyleSheet: { create: (styles) => styles },
  Text: 'Text',
  TextInput: 'TextInput',
  View: 'View',
};
const fileName = require.resolve('./HabitManagement.tsx');
const { outputText } = ts.transpileModule(readFileSync(fileName, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  fileName,
});
const component = {};
new Function('require', 'exports', outputText)((id) => {
  if (id === 'react-native') return native;
  if (id === 'react') return { useState: (initial) => [initial, () => {}] };
  if (id === './checkIns' || id === './habitChanges') return require(id + '.ts');
  return require(id);
}, component);

function render(node) {
  if (Array.isArray(node)) return node.flatMap(render);
  if (node == null || typeof node === 'boolean') return [];
  if (typeof node !== 'object') return [node];
  if (typeof node.type === 'function') return render(node.type(node.props));
  return [node, ...render(node.props.children)];
}

function managementFixture(checkIns) {
  const habit = { ...presetHabits[0], archived: true };
  const pending = { habitId: habit.id, fromHistory: false };
  let panel = { ...pending, kind: 'archived' };
  const changes = [];

  function screen() {
    return render(component.HabitManagement({
      colors: palettes.ink,
      habits: [habit],
      checkIns,
      panel,
      today: new Date(2027, 0, 2),
      phase: 'ready',
      lifecyclePending: false,
      onBack: () => { panel = { ...pending, kind: 'archived' }; },
      onRequestDelete: () => { panel = { ...pending, kind: 'delete' }; },
      onLifecycleChange: async (change) => { changes.push(change); },
    }));
  }

  function press(label) {
    const button = screen().find((item) => item.type === 'Pressable' && render(item.props.children).includes(label));
    assert.ok(button, `Expected button "${label}"`);
    assert.equal(button.props.disabled, false);
    button.props.onPress();
  }

  const visibleText = () => screen().filter((item) => item.type === 'Text')
    .map(({ props }) => render(props.children).join('')).join(' ');
  return { changes, press, visibleText };
}

test('Cancel dismisses the archived habit deletion prompt without requesting deletion', () => {
  const { press, visibleText, changes } = managementFixture(new Map());
  press('Delete permanently…');
  assert.match(visibleText(), /Delete habit\?/);
  assert.deepEqual(changes, []);
  press('Cancel');
  assert.match(visibleText(), /Archived habit/);
  assert.doesNotMatch(visibleText(), /Delete habit\?/);
  assert.deepEqual(changes, []);
});

test('confirming deletion sends the archived habit and count shown in the prompt', () => {
  const { press, visibleText, changes } = managementFixture(new Map([
    ['2027-01-01', new Set(['stretch', 'lifting'])],
    ['2027-01-02', new Set(['meditate'])],
  ]));
  press('Delete permanently…');
  assert.match(visibleText(), /Delete Stretch and 1 saved check-in\? This cannot be undone\./);
  assert.deepEqual(changes, []);
  press('Delete permanently');
  assert.deepEqual(changes, [{ action: 'delete', id: 'stretch', confirmedCheckIns: 1 }]);
});
