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
