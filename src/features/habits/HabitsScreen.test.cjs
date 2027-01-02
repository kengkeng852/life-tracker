const assert = require('node:assert/strict');
const { test } = require('node:test');
const { setImmediate } = require('node:timers/promises');

const { loadComponent, render } = require('./componentTestHarness.cjs');
const { presetHabits, setCheckIn, weekFor } = require('./checkIns.ts');
const { setQuantityEntry } = require('./quantity.ts');


function appFixture({ today = new Date(), habits = presetHabits, saved = new Map() } = {}) {
  const state = [];
  let hook = 0;
  let dark = false;
  let fontScale = 1;
  let checkIns = saved;
  let quantityEntries = new Map();
  const storage = {
    load: async () => ({ habits, checkIns, quantityEntries }),
    async save({ dateKey, habitId, done }) {
      checkIns = setCheckIn(checkIns, dateKey, habitId, done);
    },
    async saveQuantity({ dateKey, habitId, entry }) {
      quantityEntries = setQuantityEntry(quantityEntries, dateKey, habitId, entry);
    },
  };
  const { default: HabitsScreen } = loadComponent(require.resolve('./habits-screen.tsx'), {
    '../../dates/use-today': { useToday: () => today },
    '../backup/restore-context': { useSyncEdit: () => {} },
    'expo-router': { useFocusEffect: () => {} },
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
      useCallback: (callback) => callback,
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
    './HabitManagement': { HabitManagement: 'HabitManagement' },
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
    screen, control, press, getCheckIns: () => checkIns, getQuantityEntries: () => quantityEntries,
    switchToGraphiteWithLargerText() { dark = true; fontScale = 1.7; },
  };
}

function spokenDate(date) {
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

test('week navigation and check-ins survive switching from the Ink grid to the larger Graphite day', async () => {
  const now = new Date();
  const { screen, control, press, getCheckIns, switchToGraphiteWithLargerText } = appFixture({ today: now });
  const currentWeek = weekFor(now, 0);
  const lastMonday = weekFor(now, -1)[0];
  const label = (status) => `Stretch, ${spokenDate(lastMonday.date)}, ${status}`;
  const background = () => screen().find((node) => node.type === 'ScrollView').props.style.at(-1).backgroundColor;
  const hasDateRange = (week) => screen().some((node) => node.type === 'Text' &&
    node.props.accessibilityLabel === `${spokenDate(week[0].date)} to ${spokenDate(week[6].date)}`);
  const dayHeadingCount = () => screen().filter((node) => node.type === 'Text' && node.props.accessibilityRole === 'header').length;

  screen();
  await setImmediate();
  assert.equal(background(), '#ffffff');
  assert.ok(screen().includes('Mon'));
  assert.ok(screen().includes('Log lift'));
  for (const label of ['Review week', 'Month overview', 'Manage habits']) control(label);
  assert.equal(dayHeadingCount(), 1);
  assert.equal(hasDateRange(currentWeek), true);
  press('Previous week');
  assert.equal(control(label('Missed')).props.accessibilityState.checked, false);
  press(label('Missed'));
  await setImmediate();
  const checked = control(label('Done'));
  assert.equal(checked.props.accessibilityState.checked, true);
  assert.ok(render(checked).some((node) => node.type === 'View' && node.props.style.at(-1).backgroundColor === '#151515'));
  assert.deepEqual(getCheckIns(), new Map([[lastMonday.key, new Set(['stretch'])]]));

  switchToGraphiteWithLargerText();
  assert.equal(background(), '#1d1d1d');
  assert.equal(dayHeadingCount(), 2);
  for (let day = (now.getDay() + 6) % 7; day > 0; day--) press('Previous day');
  assert.equal(screen().filter(node => node.props?.accessibilityRole === 'checkbox').length, 4);
  assert.ok(screen().includes('Done'));
  assert.equal(control(label('Done')).props.accessibilityState.checked, true);
  press(label('Done'));
  await setImmediate();
  assert.equal(control(label('Missed')).props.accessibilityState.checked, false);
  assert.equal(getCheckIns().size, 0);
  press('Return to this week');
  assert.equal(hasDateRange(currentWeek), true);
  assert.ok(screen().some(node => typeof node === 'string' && node.includes('Today')));
});

test('marks remain distinct, review totals omit later and rest, and history returns to its selected review', async () => {
  const today = new Date(2026, 11, 24, 12);
  const [monday, tuesday, , thursday, friday, saturday] = weekFor(today, 0);
  const { screen, control, press } = appFixture({
    today, saved: new Map([[monday.key, new Set(['stretch', 'lifting'])], [tuesday.key, new Set(['read'])]]),
  });
  const mark = (habit, day, status) => {
    const button = control(`${habit}, ${spokenDate(day.date)}, ${status}`);
    const symbol = render(button).find(node => node.props?.testID === `habit-mark-${status.toLowerCase()}`);
    assert.equal(symbol.props.style.at(-1).width, 24);
    assert.equal(symbol.props.style.at(-1).height, 24);
    return { button, style: symbol.props.style.at(-1) };
  };
  screen();
  await setImmediate();
  assert.ok(screen().includes('21–27 Dec'));
  assert.equal(mark('Stretch', monday, 'Done').button.props.accessibilityState.checked, true);
  assert.equal(mark('Stretch', tuesday, 'Missed').button.props.disabled, false);
  assert.equal(mark('Stretch', thursday, 'Open').style.borderWidth, 2);
  assert.equal(mark('Stretch', friday, 'Later').style.borderStyle, 'dotted');
  assert.equal(mark('Stretch', friday, 'Later').button.props.disabled, true);
  assert.equal(mark('Code', saturday, 'Rest').button.props.disabled, true);
  assert.ok(screen().some(node => node.props?.accessibilityLabel === `Today, ${spokenDate(thursday.date)}`));

  press('Review week');
  assert.ok(screen().includes('Weekly review'));
  assert.ok(screen().includes('2 of 16 done so far'));
  assert.ok(screen().some(node => node.type === 'Text' && render(node.props.children).join('') === '1 of 3 this week'));
  assert.ok(!screen().includes('Log lift'));
  press('Read history, 1 of 4 due days completed');
  control(`Read, ${spokenDate(tuesday.date)}, Done`);
  press('Back to week review');
  assert.ok(screen().includes('2 of 16 done so far'));
  press('Back to habits');

  press('Next week');
  assert.ok(screen().includes('28 Dec – 3 Jan'));
  press('Review week');
  assert.ok(screen().includes('No days due'));
});

test('day arrows cross the Sunday boundary and the empty state opens the first-habit editor', async () => {
  const today = new Date(2026, 11, 27, 12);
  const { screen, press, control, switchToGraphiteWithLargerText } = appFixture({ today });
  screen();
  await setImmediate();
  switchToGraphiteWithLargerText();
  control(`Stretch, ${spokenDate(today)}, Open`);
  press('Next day');
  assert.ok(screen().includes('28 December – 3 January'));
  control(`Stretch, ${spokenDate(new Date(2026, 11, 28, 12))}, Later`);
  press('Return to this week');
  control(`Stretch, ${spokenDate(today)}, Open`);

  const lastMonday = weekFor(today, -1)[0];
  const empty = appFixture({ today, habits: [], saved: new Map([[lastMonday.key, new Set(['lifting'])]]) });
  empty.screen();
  await setImmediate();
  assert.ok(empty.screen().includes('No habits yet'));
  empty.control('Mark done, lifting, today');
  empty.press('Next week');
  empty.control('Lifting, 0 of 3 sessions');
  empty.press('Review week');
  assert.ok(empty.screen().includes('No days due'));
  empty.press('Back to habits');
  empty.press('Previous week');
  empty.press('Previous week');
  empty.control('Lifting, 1 of 3 sessions');
  empty.press('Return to this week');
  empty.press('Add your first habit');
  assert.deepEqual(empty.screen().find(node => node.type === 'HabitManagement').props.panel,
    { kind: 'editor', habitId: null, fromHistory: false });
});

const water = {
  id: 'water', label: 'Water', archived: false, quantity: { unit: 'L', increment: 1250 },
  schedule: [{ from: '2011-12-01', weekdayMask: 127, target: 2500 }],
};

test('quantity detail keeps its civil date through time zone changes before rendering, Add, Undo and Back', async (t) => {
  const savedTimeZone = process.env.TZ;
  t.after(() => {
    if (savedTimeZone === undefined) delete process.env.TZ;
    else process.env.TZ = savedTimeZone;
  });
  process.env.TZ = 'Asia/Bangkok';
  const today = new Date(2026, 11, 27, 18);
  const sunday = weekFor(today, 0)[6];
  const dateLabel = spokenDate(sunday.date);
  const { screen, press, control, getQuantityEntries } = appFixture({ today, habits: [...presetHabits, water] });
  screen();
  await setImmediate();
  press(`Water, ${dateLabel}, 0 of 2.5 L, Open`);
  const add = control(`Add 1.25 L, Water, ${dateLabel}`);
  process.env.TZ = 'Pacific/Honolulu';
  assert.notEqual(sunday.date.getDate(), 27);
  control(`Add 1.25 L, Water, ${dateLabel}`);
  add.props.onPress();
  await setImmediate();
  assert.equal(getQuantityEntries().get(sunday.key)?.get(water.id)?.amount, 1250);
  const undo = control(`Undo last amount, Water, ${dateLabel}`);
  process.env.TZ = 'Pacific/Kiritimati';
  assert.equal(today.getDay(), 1);
  undo.props.onPress();
  await setImmediate();
  assert.equal(getQuantityEntries().get(sunday.key)?.get(water.id)?.amount, 0);
  assert.deepEqual([...getQuantityEntries().keys()], [sunday.key]);
  press('Back to week');
  control(`Water, ${dateLabel}, 0 of 2.5 L, Missed`);
});

test('a quantity date skipped by a new time zone cannot redirect a stale Add to another date', async (t) => {
  const savedTimeZone = process.env.TZ;
  t.after(() => {
    if (savedTimeZone === undefined) delete process.env.TZ;
    else process.env.TZ = savedTimeZone;
  });
  process.env.TZ = 'Asia/Bangkok';
  const today = new Date(2011, 11, 30, 12);
  const dateLabel = spokenDate(today);
  const { screen, press, control, getQuantityEntries } = appFixture({ today, habits: [...presetHabits, water] });
  screen();
  await setImmediate();
  press(`Water, ${dateLabel}, 0 of 2.5 L, Open`);
  const add = control(`Add 1.25 L, Water, ${dateLabel}`);
  process.env.TZ = 'Pacific/Apia';
  assert.equal(new Date(2011, 11, 30, 12).getDate(), 31);
  add.props.onPress();
  await setImmediate();
  assert.equal(getQuantityEntries().size, 0);
  assert.ok(screen().includes('2011-12-30'));
  assert.ok(screen().includes('This date is unavailable in the current time zone.'));
  assert.ok(!screen().includes('+1.25 L'));
  press('Back to week');
  assert.ok(!screen().includes('This date is unavailable in the current time zone.'));
});
