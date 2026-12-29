const assert = require('node:assert/strict');
const { test } = require('node:test');
const { setImmediate } = require('node:timers/promises');

const { loadComponent, render } = require('./componentTestHarness.cjs');
const { presetHabits, setCheckIn, weekFor } = require('./checkIns.ts');
const { palettes } = require('../../theme/palette.ts');

function appFixture() {
  const state = [];
  let hook = 0;
  let dark = false;
  let fontScale = 1;
  let checkIns = new Map();
  const storage = {
    load: async () => ({ habits: presetHabits, checkIns }),
    async save({ dateKey, habitId, done }) {
      checkIns = setCheckIn(checkIns, dateKey, habitId, done);
    },
  };
  const { default: HabitsScreen } = loadComponent(require.resolve('./habits-screen.tsx'), {
    '../../dates/use-today': { useToday: () => new Date() },
    '../backup/restore-context': { useSyncEdit: () => {} },
    'react-native': {
      Platform: { OS: 'ios' },
      Pressable: 'Pressable',
      ScrollView: 'ScrollView',
      StyleSheet: { create: (styles) => styles, hairlineWidth: 1 },
      Text: 'Text',
      View: 'View',
      useColorScheme: () => dark ? 'dark' : 'light',
      useWindowDimensions: () => ({ width: 390, fontScale }),
    },
    react: {
      useEffect(effect, dependencies) {
        if (dependencies.length && hook === 1 && state.length === 1) effect();
      },
      useState(initial) {
        const index = hook++;
        if (index === state.length) state.push(typeof initial === 'function' ? initial() : initial);
        return [state[index], (next) => { state[index] = typeof next === 'function' ? next(state[index]) : next; }];
      },
      useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
    },
    './HabitManagement': {},
    './HabitMonthOverview': { HabitMonthOverview: () => null },
    './HabitReminders': { HabitReminders: () => null },
    './local-habit-reminders': { localHabitReminders: { refresh: async () => {} } },
    './lifting-plans': { LiftingPlans: () => null },
    '../../storage/local-nutrition': { localNutrition: { prepareTargets: async () => {} } },
    '../../storage/localCheckIns': { localCheckIns: storage },
  });

  function screen() {
    hook = 0;
    return render(HabitsScreen());
  }

  function control(label) {
    const element = screen().find((node) => node.type === 'Pressable' &&
      (node.props.accessibilityLabel ?? render(node.props.children).filter((value) => typeof value === 'string').join('')) === label);
    assert.ok(element, `Expected control "${label}"`);
    return element;
  }

  function press(label) {
    const element = control(label);
    assert.notEqual(element.props.disabled, true);
    element.props.onPress();
  }

  return {
    screen, control, press, getCheckIns: () => checkIns,
    switchToGraphiteWithLargerText() { dark = true; fontScale = 1.7; },
  };
}

function spokenDate(date) {
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

test('week navigation and check-ins survive switching from the Ink grid to the larger Graphite list', async () => {
  const { screen, control, press, getCheckIns, switchToGraphiteWithLargerText } = appFixture();
  const now = new Date();
  const currentWeek = weekFor(now, 0);
  const lastMonday = weekFor(now, -1)[0];
  const label = (status) => `Stretch, ${spokenDate(lastMonday.date)}, ${status}`;
  const background = () => screen().find((node) => node.type === 'ScrollView').props.style.at(-1).backgroundColor;
  const hasDateRange = (week) => screen().some((node) => node.type === 'Text' &&
    node.props.accessibilityLabel === `${spokenDate(week[0].date)} to ${spokenDate(week[6].date)}`);
  const dayHeadingCount = () => screen().filter((node) => node.type === 'Text' && node.props.accessibilityRole === 'header').length;

  screen();
  await setImmediate();
  assert.equal(background(), palettes.ink.background);
  assert.equal(dayHeadingCount(), 1);
  assert.equal(hasDateRange(currentWeek), true);
  press('Previous week');
  assert.equal(control(label('Missed')).props.accessibilityState.checked, false);
  press(label('Missed'));
  await setImmediate();
  const checked = control(label('Done'));
  assert.equal(checked.props.accessibilityState.checked, true);
  assert.ok(render(checked).some((node) => node.type === 'View' && node.props.style.at(-1).backgroundColor === palettes.ink.text));
  assert.deepEqual(getCheckIns(), new Map([[lastMonday.key, new Set(['stretch'])]]));

  switchToGraphiteWithLargerText();
  assert.equal(background(), palettes.graphite.background);
  assert.equal(dayHeadingCount(), 9);
  assert.equal(control(label('Done')).props.accessibilityState.checked, true);
  press(label('Done'));
  await setImmediate();
  assert.equal(control(label('Missed')).props.accessibilityState.checked, false);
  assert.equal(getCheckIns().size, 0);
  press('Next week');
  assert.equal(hasDateRange(currentWeek), true);
  press('Previous week');
  press('This week');
  assert.equal(hasDateRange(currentWeek), true);
});
