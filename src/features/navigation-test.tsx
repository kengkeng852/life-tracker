import { screen, userEvent } from '@testing-library/react-native';
import { renderRouter, testRouter } from 'expo-router/testing-library';

import { weekFor } from '../features/habits/checkIns';
import type { TaskDraft } from '../features/planner/task';
import { localCheckIns } from '../storage/localCheckIns';

jest.mock('../storage/localCheckIns', () => ({
  localCheckIns: {
    load: jest.fn(async () => ({
      habits: jest.requireActual('../features/habits/checkIns').presetHabits,
      checkIns: new Map(),
    })),
  },
}));


jest.mock('../storage/local-appointments', () => {
  const rows = new Map();
  let sequence = 0;
  return {
    localAppointments: {
      list: jest.fn(async (dateKey) => [...rows.values()].filter((row) => row.dateKey === dateKey)
        .sort((a, b) => a.time.localeCompare(b.time))),
      newId: jest.fn(async () => String(++sequence)),
      save: jest.fn(async (id, values) => { rows.set(id, { id, ...values }); }),
    },
  };
});

jest.mock('../storage/local-tasks', () => {
  const rows = new Map<string, TaskDraft & { id: string; completedOn?: string | null }>();
  let sequence = 0;
  return {
    localTasks: {
      list: jest.fn(async (dateKey) => [...rows.values()]
        .filter((row) => {
          if (row.dateKey > dateKey || (row.completedOn && row.completedOn < dateKey)) return false;
          if (row.completedOn === dateKey) return true;
          const prefix = { always: 0, day: 10, month: 7, year: 4 };
          const length = prefix[row.visibility ?? 'always'];
          return row.dateKey.slice(0, length) === dateKey.slice(0, length);
        })
        .map((row) => ({ ...row, completed: row.completedOn === dateKey }))),
      listAll: jest.fn(async () => [...rows.values()].map((row) => ({ ...row, completed: Boolean(row.completedOn) }))),
      newId: jest.fn(async () => String(++sequence)),
      save: jest.fn(async (id, values) => {
        const previous = rows.get(id)?.completedOn;
        const completedOn = previous && (previous < values.dateKey ? values.dateKey : previous);
        rows.set(id, { id, ...values, completedOn });
      }),
      setCompleted: jest.fn(async (id, dateKey, completed) => {
        const task = rows.get(id);
        if (task) task.completedOn = completed ? dateKey : null;
      }),
      remove: jest.fn(async (id) => { rows.delete(id); }),
    },
  };
});

test('launches Habits and keeps the selected week and review when returning from Planner', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 30, 12) });
  const now = new Date();
  const tab = (name: string) => screen.getByRole('button', { name });
  const weekLabel = (offset: number) => {
    const week = weekFor(now, offset);
    const date = (day: Date) => day.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    return date(week[0].date) + ' to ' + date(week[6].date);
  };
  await renderRouter('./src/app');
  const user = userEvent.setup();
  expect(screen).toHavePathname('/');
  expect(screen.getByRole('header', { name: 'Habits' })).toBeOnTheScreen();
  expect(screen.getByLabelText(weekLabel(0))).toBeOnTheScreen();
  expect(tab('Habits')).toBeSelected();
  expect(tab('Planner')).not.toBeSelected();
  const tabButtons = screen.getAllByRole('button').filter(({ props }) => typeof props.accessibilityState?.selected === 'boolean');
  expect(tabButtons).toHaveLength(2);

  await user.press(screen.getByRole('button', { name: 'Previous week' }));
  await user.press(screen.getByRole('button', { name: 'Review week' }));
  expect(screen.getByLabelText(weekLabel(-1))).toBeOnTheScreen();

  await user.press(tab('Planner'));
  expect(screen).toHavePathname('/planner');
  expect(screen.getByRole('header', { name: 'Planner' })).toBeOnTheScreen();
  expect(await screen.findByText('No tasks scheduled')).toBeOnTheScreen();
  expect(screen.queryByRole('header', { name: 'Week review' })).toBeNull();
  expect(tab('Planner')).toBeSelected();
  expect(tab('Habits')).not.toBeSelected();

  await user.press(tab('Habits'));
  expect(screen).toHavePathname('/');
  expect(screen.getByLabelText(weekLabel(-1))).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Week review' })).toBeOnTheScreen();
  expect(tab('Habits')).toBeSelected();
  expect(localCheckIns.load).toHaveBeenCalledTimes(1);
});

test('moves a Planner event off a day and restores it above a later event when moved back', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 31, 12) });
  await renderRouter('./src/app', { initialUrl: '/planner' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));
  const setField = async (label: string, value: string) => {
    await user.clear(screen.getByLabelText(label));
    await user.type(screen.getByLabelText(label), value);
  };

  expect(await screen.findByText('No tasks scheduled')).toBeOnTheScreen();
  await press('Add event');
  await press('Save');
  expect(screen.getByRole('alert')).toHaveTextContent('Enter an event title.');
  await setField('Event title', 'Checkup');
  await setField('Time (HH:MM)', '09:30');
  await press('Save');
  expect(await screen.findByRole('header', { name: 'Schedule' })).toBeOnTheScreen();

  await press('09:30 Checkup');
  await setField('Date (YYYY-MM-DD)', '2027-01-01');
  await press('Save');
  expect(await screen.findByText('No tasks scheduled')).toBeOnTheScreen();
  expect(screen.queryByRole('header', { name: 'Schedule' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Add event' })).toBeOnTheScreen();

  await press('Add event');
  await setField('Event title', 'Dinner');
  await setField('Time (HH:MM)', '19:00');
  await press('Save');
  await screen.findByRole('button', { name: '19:00 Dinner' });
  await press('Next day');
  await screen.findByRole('button', { name: '09:30 Checkup' });
  await press('09:30 Checkup');
  await setField('Date (YYYY-MM-DD)', '2026-12-31');
  await press('Save');
  expect(await screen.findByText('No tasks scheduled')).toBeOnTheScreen();
  expect(screen.queryByRole('header', { name: 'Schedule' })).toBeNull();
  await press('Previous day');
  await screen.findByRole('button', { name: '09:30 Checkup' });
  const events = screen.getAllByRole('button', { name: /^\d{2}:\d{2} / });
  expect(events.map(({ props }) => props.accessibilityLabel)).toEqual(['09:30 Checkup', '19:00 Dinner']);
});

test('creates, moves, completes, restores, and confirms deletion of a task without changing the schedule', async () => {
  jest.useFakeTimers({ now: new Date(2028, 0, 7, 12) });
  await renderRouter('./src/app', { initialUrl: '/planner' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));
  const set = async (label: string, value: string) => {
    await user.clear(screen.getByLabelText(label));
    await user.type(screen.getByLabelText(label), value);
  };

  expect(await screen.findByText('No tasks scheduled')).toBeOnTheScreen();
  expect(screen.queryByRole('header', { name: 'Schedule' })).toBeNull();
  await press('Add task');
  await set('Task title', 'Buy beans');
  await press('Save');
  const active = await screen.findByRole('checkbox', { name: 'Complete Buy beans' });
  expect(active).not.toBeChecked();

  await press('Edit Buy beans');
  await set('Task title', 'Buy coffee beans');
  await set('Date (YYYY-MM-DD)', '2028-01-08');
  await press('Save');
  await screen.findByText('No tasks scheduled');
  expect(screen.queryByRole('button', { name: 'Edit Buy coffee beans' })).toBeNull();

  await press('Next day');
  const movedTask = await screen.findByRole('checkbox', { name: 'Complete Buy coffee beans' });
  await press('Add event');
  await set('Event title', 'Dinner');
  await set('Time (HH:MM)', '20:00');
  await press('Save');
  await screen.findByRole('button', { name: '20:00 Dinner' });

  await user.press(movedTask);
  await screen.findByText('All tasks complete');
  expect(screen.queryByRole('checkbox', { name: 'Complete Buy coffee beans' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Edit Buy coffee beans' })).toBeNull();
  await press('Completed · 1');
  const completed = screen.getByRole('checkbox', { name: 'Restore Buy coffee beans' });
  expect(completed).toBeChecked();
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  expect(screen.queryByText('Stretch')).toBeNull();

  await user.press(completed);
  await screen.findByRole('checkbox', { name: 'Complete Buy coffee beans' });
  expect(screen.queryByRole('button', { name: 'Completed · 1' })).toBeNull();

  await press('Edit Buy coffee beans');
  await press('Delete task');
  expect(screen.getByRole('header', { name: 'Delete task?' })).toBeOnTheScreen();
  await press('Cancel');
  expect(screen.getByRole('header', { name: 'Edit task' })).toBeOnTheScreen();
  await press('Delete task');
  await press('Confirm delete');
  await screen.findByText('No tasks scheduled');
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.getByRole('button', { name: '20:00 Dinner' })).toBeOnTheScreen();
  const headings = screen.getAllByRole('header').map(({ props }) => props.children);
  expect(headings).toEqual(['Planner', 'Schedule', 'To do']);
});

test('carries a single task across New Year and stops after its recorded completion day', async () => {
  jest.useFakeTimers({ now: new Date(2030, 11, 31, 12) });
  const original = new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  await renderRouter('./src/app', { initialUrl: '/planner' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));

  await press('Add task');
  await user.type(screen.getByLabelText('Task title'), 'Return the library book');
  await press('Save');
  await screen.findByRole('button', { name: 'Edit Return the library book' });
  expect(screen.queryByText('Yesterday')).toBeNull();

  await press('Next day');
  expect(await screen.findByText('Yesterday')).toBeOnTheScreen();
  expect(screen.getAllByRole('checkbox', { name: 'Complete Return the library book' })).toHaveLength(1);

  await press('Next day');
  expect(await screen.findByText(original)).toBeOnTheScreen();
  expect(screen.queryByText('Yesterday')).toBeNull();
  expect(screen.getAllByRole('checkbox', { name: 'Complete Return the library book' })).toHaveLength(1);
  await user.press(screen.getByRole('checkbox', { name: 'Complete Return the library book' }));
  await user.press(await screen.findByRole('button', { name: 'Completed · 1' }));
  expect(screen.getByRole('checkbox', { name: 'Restore Return the library book' })).toBeChecked();

  await press('Next day');
  await screen.findByText('No tasks scheduled');
  expect(screen.queryByRole('button', { name: 'Edit Return the library book' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Completed · 1' })).toBeNull();

  await press('Previous day');
  expect(await screen.findByRole('checkbox', { name: 'Restore Return the library book' })).toBeChecked();
  await press('Previous day');
  expect(await screen.findByText('Yesterday')).toBeOnTheScreen();
  expect(screen.getByRole('checkbox', { name: 'Complete Return the library book' })).not.toBeChecked();
});

test('edits an expired task from All tasks and makes it visible again without creating a duplicate', async () => {
  jest.useFakeTimers({ now: new Date(2032, 11, 30, 12) });
  await renderRouter('./src/app', { initialUrl: '/planner' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));

  await press('Add task');
  await user.type(screen.getByLabelText('Task title'), 'Check the pantry');
  expect(screen.getByRole('radio', { name: 'No end date' })).toBeChecked();
  await user.press(screen.getByRole('radio', { name: 'End of start day' }));
  await press('Save');
  await screen.findByRole('button', { name: 'Edit Check the pantry' });
  await press('Next day');
  await screen.findByText('No tasks scheduled');
  expect(screen.queryByRole('button', { name: 'Edit Check the pantry' })).toBeNull();

  expect(screen).toHavePathnameWithParams('/planner?date=2032-12-31');
  await press('All tasks');
  expect(screen).toHavePathname('/planner/all-tasks');
  expect(screen.getByRole('button', { name: 'Planner' })).toBeSelected();
  expect(screen.getByRole('button', { name: 'Habits' })).not.toBeSelected();
  await testRouter.back('/planner?date=2032-12-31');
  expect(screen).toHavePathnameWithParams('/planner?date=2032-12-31');
  await screen.findByText('No tasks scheduled');

  await press('All tasks');
  expect(screen).toHavePathname('/planner/all-tasks');
  expect(screen.getByRole('header', { name: 'All tasks' })).toBeOnTheScreen();
  const expired = await screen.findByRole('button', { name: 'Edit Check the pantry' });
  expect(expired).toBeOnTheScreen();
  await user.press(expired);
  expect(screen.getByRole('radio', { name: 'End of start day' })).toBeChecked();
  await user.clear(screen.getByLabelText('Task title'));
  await user.type(screen.getByLabelText('Task title'), 'Check the kitchen cabinets');
  await user.press(screen.getByRole('radio', { name: 'End of start month' }));
  await press('Save');
  expect(await screen.findByRole('button', { name: 'Edit Check the kitchen cabinets' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Edit Check the pantry' })).toBeNull();

  await press('Back to Planner');
  expect(screen).toHavePathnameWithParams('/planner?date=2032-12-31');
  const resumed = await screen.findByRole('checkbox', { name: 'Complete Check the kitchen cabinets' });
  expect(resumed).not.toBeChecked();
  expect(screen.getAllByRole('checkbox', { name: 'Complete Check the kitchen cabinets' })).toHaveLength(1);
  await press('Next day');
  await screen.findByText('No tasks scheduled');
  expect(screen.queryByRole('button', { name: 'Edit Check the kitchen cabinets' })).toBeNull();

  await press('All tasks');
  await user.press(await screen.findByRole('button', { name: 'View date for Check the kitchen cabinets' }));
  expect(screen).toHavePathnameWithParams('/planner?date=2032-12-30');
  await screen.findByRole('checkbox', { name: 'Complete Check the kitchen cabinets' });
  expect(screen.queryByText('Yesterday')).toBeNull();
});

test('opens an All tasks deep link inside Planner and returns to Today', async () => {
  jest.useFakeTimers({ now: new Date(2033, 0, 2, 12) });
  await renderRouter('./src/app', { initialUrl: '/planner/all-tasks' });
  const user = userEvent.setup();
  expect(screen).toHavePathname('/planner/all-tasks');
  expect(screen.getByRole('button', { name: 'Planner' })).toBeSelected();
  await user.press(screen.getByRole('button', { name: 'Back to Planner' }));
  expect(screen).toHavePathnameWithParams('/planner');
  expect(screen.getByText('Today')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Next day' }));
  expect(screen).toHavePathnameWithParams('/planner?date=2033-01-03');
  await user.press(screen.getByRole('button', { name: 'Go to today' }));
  expect(screen).toHavePathnameWithParams('/planner');
  expect(screen.getByText('Today')).toBeOnTheScreen();
});
