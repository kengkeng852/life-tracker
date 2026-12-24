import { screen, userEvent } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import { weekFor } from '../features/habits/checkIns';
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
  expect(screen.getByText('No plans for today.')).toBeOnTheScreen();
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

  expect(await screen.findByText('No plans for today.')).toBeOnTheScreen();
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
  expect(await screen.findByText('No plans for today.')).toBeOnTheScreen();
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
  expect(await screen.findByText('No events on this day.')).toBeOnTheScreen();
  expect(screen.queryByRole('header', { name: 'Schedule' })).toBeNull();
  await press('Previous day');
  await screen.findByRole('button', { name: '09:30 Checkup' });
  const events = screen.getAllByRole('button', { name: /^\d{2}:\d{2} / });
  expect(events.map(({ props }) => props.accessibilityLabel)).toEqual(['09:30 Checkup', '19:00 Dinner']);
});
