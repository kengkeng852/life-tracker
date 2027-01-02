import { act, fireEvent, screen, userEvent, within } from '@testing-library/react-native';
import { digest } from 'expo-crypto';
import { getDocumentAsync } from 'expo-document-picker';
import { File } from 'expo-file-system';
import { launchImageLibraryAsync, type ImagePickerAsset } from 'expo-image-picker';
import { renderRouter, testRouter } from 'expo-router/testing-library';
import { shareAsync } from 'expo-sharing';
import * as ReactNative from 'react-native';

import { presetHabits, weekFor, type CheckIns } from '../features/habits/checkIns';
import { setQuantityEntry, type QuantityEntries } from '../features/habits/quantity';
import type { Appointment } from '../features/planner/appointment';
import type { TaskDraft } from '../features/planner/task';
import { RestoreRequiresCleanInstallationError } from '../storage/backup';
import { hasCloudConfig } from '../storage/cloud-connection';
import { localAppointments } from '../storage/local-appointments';
import { exportLocalBackup, restoreLocalBackup } from '../storage/local-backup';
import { localMoney } from '../storage/local-money';
import { localNotes } from '../storage/local-notes';
import { localPrivateSync } from '../storage/local-private-sync';
import { localNutrition } from '../storage/local-nutrition';
import { localReflection } from '../storage/local-reflection';
import { localTasks } from '../storage/local-tasks';
import { localCheckIns } from '../storage/localCheckIns';
import { signInPrivateSync } from '../storage/supabase-private-sync';
import { palettes } from '../theme/palette';
import type { Note, NoteFolder } from './notes/note';
import type { Mood } from './reflection/mood';
import type { Reflection } from './reflection/reflection';
import type { Ingredient, Meal, MealEntry, SavedIngredient } from './nutrition/meal';
import type { NutritionMode, NutritionTargets, TargetBaseline } from './nutrition/targets';
import type { Transaction } from './money/transaction';
import { createSlipReader } from './money/read-slip-text';

const mockReadBackupFile = jest.fn<Promise<string>, []>();
const mockWriteBackupFile = jest.fn<Promise<void>, [string]>(async () => {});
const mockAppointmentRows = new Map<string, Appointment>();
const mockTaskRows = new Map<string, TaskDraft & { id: string; completedOn?: string | null; marks?: Set<string> }>();
const mockNoteRows = new Map<string, Note>();
const mockReflectionRows = new Map<string, Reflection>();
const mockFolderRows = new Map<string, NoteFolder>();
const mockMealRows = new Map<string, MealEntry & { dateKey: string }>();
const mockMealFavorites = new Map<string, MealEntry>();
const mockIngredients = new Map<string, SavedIngredient>();
const mockLiftingPlans = new Map<string, string>();
const mockDayModes = new Map<string, NutritionMode>();
const mockHabitReminderRequests: boolean[] = [];
const mockHabitReminderQueue = new Map<string, Date>();
let mockHabitReminderSettings: { time: string | null; skippedDate: string | null; queuedIds: readonly string[] } | null;
let mockHabitReminderPermission: boolean;
let mockTargets: NutritionTargets | undefined;
let mockTargetBaseline: TargetBaseline | undefined;
let mockLocalPresets: NutritionTargets | null;
let mockSavedCheckIns: CheckIns;
const mockMoneyEntries = new Map<string, Transaction>();
const mockMonthlyLimits = new Map<string, number>();
let mockMoneySequence = 0;
const appThemes = [
  { name: 'Ink', scheme: 'light', palette: palettes.ink },
  { name: 'Graphite', scheme: 'dark', palette: palettes.graphite },
] as const;

beforeEach(() => {
  mockAppointmentRows.clear();
  mockTaskRows.clear();
  mockNoteRows.clear();
  mockReflectionRows.clear();
  mockFolderRows.clear();
  mockMealRows.clear();
  mockMealFavorites.clear();
  mockIngredients.clear();
  mockLiftingPlans.clear();
  mockDayModes.clear();
  mockHabitReminderRequests.length = 0;
  mockHabitReminderQueue.clear();
  mockHabitReminderSettings = null;
  mockHabitReminderPermission = false;
  mockTargets = undefined;
  mockTargetBaseline = undefined;
  mockLocalPresets = null;
  mockSavedCheckIns = new Map();
  mockMoneyEntries.clear();
  mockMonthlyLimits.clear();
  mockMoneySequence = 0;
});

afterEach(() => {
  jest.restoreAllMocks();
});

jest.mock('../storage/local-money', () => ({ localMoney: {
  list: jest.fn(async (start: string, end = start) => [...mockMoneyEntries.values()].filter(({ dateKey }) => dateKey >= start && dateKey <= end)),
  readMonthlyBudget: jest.fn(async (month: string) => ({
    limit: mockMonthlyLimits.get(month) ?? null,
    spent: [...mockMoneyEntries.values()].reduce((total, entry) =>
      entry.kind === 'expense' && entry.dateKey.slice(0, 7) === month ? total + entry.satang : total, 0),
  })),
  setMonthlyLimit: jest.fn(async (month: string, satang: number | null) => {
    if (satang === null) mockMonthlyLimits.delete(month);
    else mockMonthlyLimits.set(month, satang);
  }),
  newId: jest.fn(async () => `transaction-${++mockMoneySequence}`),
  add: jest.fn(async (entry: Transaction) => { mockMoneyEntries.set(entry.id, entry); }),
  existingSlipIds: jest.fn(async (ids: string[]) => new Set(ids.filter((id) => mockMoneyEntries.has(id)))),
  recordSlipExpenses: jest.fn(async (expenses: Transaction[]) => {
    const added: string[] = [];
    for (const entry of expenses) {
      if (mockMoneyEntries.has(entry.id)) continue;
      mockMoneyEntries.set(entry.id, entry);
      added.push(entry.id);
    }
    return added;
  }),
  correct: jest.fn(async (before: Transaction, after: Transaction, retry = false) => {
    const stored = mockMoneyEntries.get(before.id);
    if (JSON.stringify(stored) !== JSON.stringify(before)) return retry && JSON.stringify(stored) === JSON.stringify(after);
    mockMoneyEntries.set(after.id, after);
    return true;
  }),
  update: jest.fn(async (entry: Transaction) => {
    if (!mockMoneyEntries.has(entry.id)) throw new RangeError('This transaction is no longer available.');
    mockMoneyEntries.set(entry.id, entry);
  }),
  remove: jest.fn(async (id: string) => { mockMoneyEntries.delete(id); }),
} }));

jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn(), UIImagePickerPreferredAssetRepresentationMode: { Current: 'current' } }));
jest.mock('expo-crypto', () => ({ digest: jest.fn(), CryptoDigestAlgorithm: { SHA256: 'SHA-256' } }));
jest.mock('./money/read-slip-text', () => ({ createSlipReader: jest.fn() }));

jest.mock('../storage/local-nutrition', () => {
  let sequence = 0;
  const { localDateKey } = jest.requireActual<typeof import('../dates/local-date')>('../dates/local-date');
  const { defaultTargets, legacyBaseline } = jest.requireActual<typeof import('./nutrition/targets')>('./nutrition/targets');
  function prepareTargets() {
    const lifted = Array.from(mockSavedCheckIns).flatMap(([date, ids]) => ids.has('lifting') ? [date] : []);
    mockTargetBaseline ??= legacyBaseline(localDateKey(new Date()), null, lifted);
    return mockTargetBaseline;
  }
  return { get configuredNutritionPresets() { return mockLocalPresets; }, localNutrition: {
    prepareTargets: jest.fn(async () => { prepareTargets(); }),
    listMeals: jest.fn(async (dateKey: string) => [...mockMealRows.values()].filter((row) => row.dateKey === dateKey)),
    listFavorites: jest.fn(async () => [...mockMealFavorites.values()]),
    listRecentMeals: jest.fn(async () => [...mockMealRows.values()].reverse()
      .map(({ id, name, nutrients, parts, source }) => ({ id, name, nutrients, parts, source }))
      .filter((meal, index, rows) => rows.findIndex((other) =>
        JSON.stringify({ ...other, id: '' }) === JSON.stringify({ ...meal, id: '' })) === index)
      .slice(0, 6)),
    listIngredients: jest.fn(async () => [...mockIngredients.values()]),
    saveIngredient: jest.fn(async (id: string, ingredient: Ingredient) => { mockIngredients.set(id, { ...ingredient, id }); }),
    readPlanning: jest.fn(async (dateKey: string) => {
      const targets: NutritionTargets = mockTargets ?? defaultTargets;
      const { legacy } = prepareTargets();
      const savedMode = mockDayModes.get(dateKey) ?? null;
      if (!savedMode && legacy && dateKey < legacy.before && legacy.lifted.includes(dateKey)) {
        return { targets, savedMode, day: { mode: 'weights', target: legacy.targets.workout } };
      }
      const mode = savedMode ?? 'rest';
      return { targets, savedMode, day: { mode, target: targets[mode] } };
    }),
    saveDayMode: jest.fn(async (dateKey: string, mode: NutritionMode) => { mockDayModes.set(dateKey, mode); }),
    saveTargets: jest.fn(async (targets: NutritionTargets) => { mockTargets = targets; }),
    listPlans: jest.fn(async (first: string, last = first) => [...mockLiftingPlans].flatMap(([id, dateKey]) =>
      dateKey >= first && dateKey <= last ? [{ id, dateKey }] : [])),
    savePlan: jest.fn(async (id: string, dateKey: string) => { mockLiftingPlans.set(id, dateKey); }),
    removePlan: jest.fn(async (id: string) => { mockLiftingPlans.delete(id); }),
    newId: jest.fn(async () => String(++sequence)),
    log: jest.fn(async (id: string, dateKey: string, meal: Meal, favorite: boolean) => {
      mockMealRows.set(id, { ...meal, id, dateKey });
      if (favorite) mockMealFavorites.set(id, { ...meal, id });
    }),
    updateLog: jest.fn(async (id: string, dateKey: string, meal: Meal) => {
      if (mockMealRows.get(id)?.dateKey === dateKey) mockMealRows.set(id, { ...meal, id, dateKey });
    }),
    removeLog: jest.fn(async (id: string, dateKey: string) => {
      if (mockMealRows.get(id)?.dateKey === dateKey) mockMealRows.delete(id);
    }),
  } };
});

jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(async () => true), shareAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache' },
  File: jest.fn().mockImplementation((...parts: string[]) => ({
    uri: parts.join('/'), create: jest.fn(), write: mockWriteBackupFile, text: () => mockReadBackupFile(), delete: jest.fn(),
  })),
}));

jest.mock('../storage/local-backup', () => ({
  exportLocalBackup: jest.fn(),
  restoreLocalBackup: jest.fn(jest.requireActual('../storage/local-backup').restoreLocalBackup),
}));

jest.mock('../storage/cloud-connection', () => ({
  hasCloudConfig: jest.fn(() => false),
  checkCloudConnection: jest.fn(),
}));
jest.mock('../storage/local-private-sync', () => ({
  localPrivateSync: { status: jest.fn(), setEnabled: jest.fn(), sync: jest.fn(), resolve: jest.fn() },
}));
jest.mock('../storage/supabase-private-sync', () => ({
  ...jest.requireActual('../storage/supabase-private-sync'),
  signInPrivateSync: jest.fn(),
}));

jest.mock('../storage/localCheckIns', () => ({
  localCheckIns: {
    load: jest.fn(async () => ({
      habits: jest.requireActual('../features/habits/checkIns').presetHabits,
      checkIns: mockSavedCheckIns,
    })),
    completedLifting: jest.fn(async (dateKey: string, sourceDateKey = dateKey) => new Set(
      [dateKey, sourceDateKey].filter((key) => mockSavedCheckIns.get(key)?.has('lifting')),
    )),
    save: jest.fn(async ({ dateKey, habitId, done }) => {
      mockSavedCheckIns = jest.requireActual('../features/habits/checkIns').setCheckIn(mockSavedCheckIns, dateKey, habitId, done);
    }),
    saveHabit: jest.fn(),
    saveQuantity: jest.fn(),
    changeHabitLifecycle: jest.fn(),
  },
}));

jest.mock('./habits/local-habit-reminders', () => ({
  localHabitReminders: jest.requireActual('./habits/habit-reminders').createHabitReminderService({
    supported: true,
    now: () => new Date(),
    readSettings: async () => mockHabitReminderSettings,
    saveSettings: async (settings: typeof mockHabitReminderSettings) => { mockHabitReminderSettings = settings; },
    readHabits: async () => jest.requireActual('./habits/checkIns').presetHabits,
    async permission(ask: boolean) {
      mockHabitReminderRequests.push(ask);
      return mockHabitReminderPermission;
    },
    list: async () => [...mockHabitReminderQueue.keys()],
    cancel: async (id: string) => { mockHabitReminderQueue.delete(id); },
    schedule: async (id: string, date: Date) => { mockHabitReminderQueue.set(id, date); },
  }),
}));

jest.mock('../storage/local-notes', () => {
  let sequence = 0;
  const { normalizeFolderName, NoteFolderError } = jest.requireActual('./notes/note');
  return {
    localNotes: {
      list: jest.fn(async () => [...mockNoteRows.values()].sort((a, b) => b.createdAt - a.createdAt)),
      listFolders: jest.fn(async () => [...mockFolderRows.values()]),
      newId: jest.fn(async () => String(++sequence)),
      createFolder: jest.fn(async (id: string, value: string) => {
        const { name, nameKey } = normalizeFolderName(value);
        if ([...mockFolderRows.values()].some((row) => row.id !== id && normalizeFolderName(row.name).nameKey === nameKey)) {
          throw new NoteFolderError('A folder with that name already exists. Choose another name.', true);
        }
        mockFolderRows.set(id, { id, name });
      }),
      create: jest.fn(async (note: Note) => { mockNoteRows.set(note.id, note); }),
      updateMatching: jest.fn(async (before: Note, text: string, folderId: string | null, retry = false) => {
        const existing = mockNoteRows.get(before.id);
        const updated = { ...before, text, folderId };
        if (JSON.stringify(existing) !== JSON.stringify(before)) {
          return retry && JSON.stringify(existing) === JSON.stringify(updated);
        }
        mockNoteRows.set(before.id, updated);
        return true;
      }),
      removeMatching: jest.fn(async (note: Note, retry = false) => {
        const existing = mockNoteRows.get(note.id);
        if (!existing) return retry;
        if (JSON.stringify(existing) !== JSON.stringify(note)) return false;
        return mockNoteRows.delete(note.id);
      }),
      restoreDeleted: jest.fn(async (note: Note, retry = false) => {
        const restored = note.folderId && !mockFolderRows.has(note.folderId) ? { ...note, folderId: null } : note;
        const existing = mockNoteRows.get(note.id);
        if (existing) return retry && JSON.stringify(existing) === JSON.stringify(restored);
        mockNoteRows.set(note.id, restored);
        return true;
      }),
    },
  };
});

jest.mock('../storage/local-reflection', () => ({
  localReflection: {
    read: jest.fn(async (dateKey: string) => mockReflectionRows.get(dateKey) ?? null),
    saveMood: jest.fn(async (dateKey: string, mood: Mood) => {
      mockReflectionRows.set(dateKey, { mood, text: mockReflectionRows.get(dateKey)?.text ?? null });
    }),
    saveText: jest.fn(async (dateKey: string, value: string) => {
      const entry = mockReflectionRows.get(dateKey);
      if (!entry) throw new Error('Mood is unavailable');
      mockReflectionRows.set(dateKey, { ...entry, text: value.trim() || null });
    }),
    remove: jest.fn(async (dateKey: string) => { mockReflectionRows.delete(dateKey); }),
  },
}));

jest.mock('../storage/local-appointments', () => {
  let sequence = 0;
  return {
    localAppointments: {
      list: jest.fn(async (dateKey) => [...mockAppointmentRows.values()].filter((row) => row.dateKey === dateKey)
        .sort((a, b) => a.time.localeCompare(b.time))),
      newId: jest.fn(async () => String(++sequence)),
      save: jest.fn(async (id, values) => { mockAppointmentRows.set(id, { id, ...values }); }),
      remove: jest.fn(async (id) => { mockAppointmentRows.delete(id); }),
    },
  };
});

jest.mock('../storage/local-tasks', () => {
  let sequence = 0;
  return {
    localTasks: {
      list: jest.fn(async (dateKey) => [...mockTaskRows.values()]
        .filter((row) => {
          if (row.marks?.has(dateKey)) return true;
          if (row.dateKey > dateKey || (row.completedOn && row.completedOn < dateKey)) return false;
          if (row.completedOn === dateKey) return true;
          const mask = row.weekdayMask ?? 0;
          const weekday = new Date(dateKey + 'T12:00:00').getDay();
          if (mask && !(mask & (1 << weekday))) return false;
          const prefix = { always: 0, day: 10, month: 7, year: 4 };
          const length = prefix[row.visibility ?? 'always'];
          return row.dateKey.slice(0, length) === dateKey.slice(0, length);
        })
        .map((row) => ({ ...row, completed: row.completedOn === dateKey || Boolean(row.marks?.has(dateKey)) }))),
      listAll: jest.fn(async () => [...mockTaskRows.values()].map((row) => ({ ...row, completed: Boolean(row.completedOn) }))),
      newId: jest.fn(async () => String(++sequence)),
      save: jest.fn(async (id, values) => {
        const current = mockTaskRows.get(id);
        const previous = current?.completedOn;
        const completedOn = previous && (previous < values.dateKey ? values.dateKey : previous);
        mockTaskRows.set(id, { ...current, id, ...values, completedOn });
      }),
      saveChecklist: jest.fn(async (id, values: TaskDraft) => {
        values.title.split('\n').filter(Boolean).forEach((title, index) => {
          const key = id + ':' + index;
          if (!mockTaskRows.has(key)) mockTaskRows.set(key, { ...values, id: key, title });
        });
      }),
      setCompleted: jest.fn(async (id, dateKey, completed, recurring) => {
        const task = mockTaskRows.get(id);
        if (!task) return;
        if (recurring) {
          task.marks ??= new Set();
          if (completed) task.marks.add(dateKey);
          else task.marks.delete(dateKey);
        } else task.completedOn = completed ? dateKey : null;
      }),
      remove: jest.fn(async (id) => { mockTaskRows.delete(id); }),
    },
  };
});

function plannerDateLabel(key: string) {
  const date = new Date(key + 'T12:00:00');
  return date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

function plannerDateButton(key: string) {
  return screen.getByRole('button', { name: plannerDateLabel(key) });
}

function habitWeekLabel(now: Date, offset: number) {
  const week = weekFor(now, offset);
  const date = (day: Date) => day.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  return date(week[0].date) + ' to ' + date(week[6].date);
}

test('centers all five tab captions, including More, without changing the selected route on drawer open', async () => {
  await renderRouter('./src/app');
  const user = userEvent.setup();
  const tab = (name: string) => screen.getByRole('button', { name });

  for (const name of ['Habits', 'Planner', 'Nutrition', 'Money', 'More']) {
    const label = within(tab(name)).getByText(name);
    expect(label.parent).toHaveStyle({ flexGrow: 1, justifyContent: 'center', alignItems: 'center' });
    expect(label.props).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true, minimumFontScale: 0.7 });
  }

  await user.press(tab('Money'));
  expect(screen).toHavePathname('/money');
  expect(tab('Money')).toBeSelected();
  expect(within(tab('Money')).getByTestId('active-tab-indicator')).toBeOnTheScreen();
  expect(screen.getAllByTestId('active-tab-indicator')).toHaveLength(1);
  expect(tab('More')).not.toBeSelected();

  await user.press(tab('More'));
  expect(screen.getByRole('header', { name: 'More' })).toBeOnTheScreen();
  expect(tab('Money')).toBeSelected();
  expect(within(tab('Money')).queryByTestId('active-tab-indicator')).toBeNull();
  expect(screen.queryByTestId('active-tab-indicator')).toBeNull();
  await user.press(tab('Close More'));
  expect(screen).toHavePathname('/money');
  expect(tab('Money')).toBeSelected();
});

test.each(appThemes)('launches Habits and keeps the selected week and review when returning from Planner in $name', async ({ scheme, palette }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  jest.spyOn(ReactNative.Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 2, fontScale: 1 });
  jest.useFakeTimers({ now: new Date(2026, 11, 30, 12) });
  const now = new Date();
  const tab = (name: string) => screen.getByRole('button', { name });
  const weekLabel = (offset: number) => habitWeekLabel(now, offset);
  const priorLoads = jest.mocked(localCheckIns.load).mock.calls.length;
  await renderRouter('./src/app');
  const user = userEvent.setup();
  expect(screen).toHavePathname('/');
  expect(screen.getByRole('header', { name: weekLabel(0) })).toHaveStyle({ color: palette.text });
  const mark = (status: string) => screen.getByRole('checkbox', { name: `Stretch, ${now.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}, ${status}` });
  await user.press(mark('Open'));
  expect(mark('Done')).toBeChecked();
  await user.press(mark('Done'));
  expect(mark('Open')).not.toBeChecked();
  expect(screen.getByLabelText(weekLabel(0))).toBeOnTheScreen();
  expect(tab('Habits')).toBeSelected();
  expect(tab('Planner')).not.toBeSelected();
  expect(within(tab('Habits')).getByTestId('active-tab-indicator')).toHaveStyle({ width: 24, height: 3 });
  expect(within(tab('Planner')).queryByTestId('active-tab-indicator')).toBeNull();
  expect(screen.getAllByTestId('active-tab-indicator')).toHaveLength(1);
  const tabButtons = screen.getAllByRole('button').filter(({ props }) => typeof props.accessibilityState?.selected === 'boolean');
  expect(tabButtons).toHaveLength(4);

  await user.press(screen.getByRole('button', { name: 'Previous week' }));
  await user.press(screen.getByRole('button', { name: 'Review week' }));
  expect(screen.getByLabelText(weekLabel(-1))).toBeOnTheScreen();

  await user.press(tab('Planner'));
  expect(screen).toHavePathname('/planner');
  expect(screen.getByRole('header', { name: 'Today' })).toBeOnTheScreen();
  expect(await screen.findByText('No tasks planned')).toBeOnTheScreen();
  expect(screen.queryByRole('header', { name: 'Weekly review' })).toBeNull();
  expect(tab('Planner')).toBeSelected();
  expect(tab('Habits')).not.toBeSelected();
  expect(within(tab('Planner')).getByTestId('active-tab-indicator')).toBeOnTheScreen();

  await user.press(tab('Habits'));
  expect(screen).toHavePathname('/');
  expect(screen.getByLabelText(weekLabel(-1))).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Weekly review' })).toBeOnTheScreen();
  expect(tab('Habits')).toBeSelected();
  expect(localCheckIns.load).toHaveBeenCalledTimes(priorLoads + 1);
});

test('restores a habit from the archived list and retains its check-in', async () => {
  const now = new Date(2026, 11, 24, 12);
  jest.useFakeTimers({ now });
  const [stretch] = presetHabits;
  const checkIns = new Map([['2026-12-24', new Set([stretch.id])]]);
  jest.mocked(localCheckIns.load).mockResolvedValueOnce({ checkIns, habits: [{ ...stretch, archived: true }] });
  jest.mocked(localCheckIns.changeHabitLifecycle).mockResolvedValueOnce({ data: { checkIns, habits: [stretch] } });

  await renderRouter('./src/app');
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  const savedLabel = `Stretch, ${now.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}, Done`;
  expect(screen.getByRole('header', { name: 'No habits yet' })).toBeOnTheScreen();
  await press('Manage habits');
  await press('Archived habits');
  expect(screen.getByRole('header', { name: 'Archived habits' })).toBeOnTheScreen();
  await press('Stretch history');
  expect(screen.getByLabelText(savedLabel)).toBeOnTheScreen();
  expect(screen.queryByRole('checkbox', { name: savedLabel })).toBeNull();
  await press('Back to manage');
  expect(screen.getByRole('header', { name: 'Archived habits' })).toBeOnTheScreen();
  await press('Restore or delete Stretch');
  await press('Restore');
  expect(localCheckIns.changeHabitLifecycle).toHaveBeenLastCalledWith({ action: 'restore', id: stretch.id });
  expect(screen.getByRole('checkbox', { name: savedLabel })).toBeChecked();
});

test.each(appThemes)('opens the monthly Habits overview and reads scheduled and historical dates in $name', async ({ scheme, palette }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  jest.spyOn(ReactNative.Dimensions, 'get').mockReturnValue({
    width: 390, height: 844, scale: 2, fontScale: scheme === 'dark' ? 1.7 : 1,
  });
  jest.useFakeTimers({ now: new Date(2026, 11, 30, 12) });
  mockSavedCheckIns = new Map([
    ['2026-12-26', new Set(['practice', 'old', 'lifting'])],
    ['2026-12-30', new Set(['practice'])],
  ]);
  jest.mocked(localCheckIns.load).mockResolvedValueOnce({ checkIns: mockSavedCheckIns, habits: [
    { id: 'practice', label: 'Practice', archived: false, schedule: [
      { from: '2026-12-01', weekdayMask: 1 << 6 },
      { from: '2026-12-28', weekdayMask: (1 << 3) | (1 << 4) },
    ] },
    { id: 'old', label: 'Old practice', archived: true, schedule: [{ from: '2026-12-01', weekdayMask: 127 }] },
  ] });
  await renderRouter('./src/app');
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  const monthLabel = (year: number, month: number) => new Date(year, month, 1, 12)
    .toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const dateButton = (key: string, summary: string) => screen.getByRole('button', { name: `${plannerDateLabel(key)}, ${summary}` });
  const todayButton = () => dateButton('2026-12-30', 'today, 1 of 1 due completed');
  const historicalButton = () => dateButton('2026-12-26', '1 of 1 due completed');
  const firstJanuaryButton = () => dateButton('2027-01-01', 'No habits scheduled');

  if (scheme === 'dark') {
    for (let day = 0; day < 3; day++) await press('Previous day');
  } else {
    await press('Previous week');
  }
  await press('Review week');
  await press('Month overview');
  expect(screen.getByRole('header', { name: 'Month overview' })).toHaveStyle({ color: palette.text });
  expect(screen.getByRole('header', { name: monthLabel(2026, 11) })).toBeOnTheScreen();
  expect(screen.getByText('2 of 5 due completed')).toBeOnTheScreen();
  expect(screen.getByText('6 scheduled')).toBeOnTheScreen();
  expect(todayButton()).toBeSelected();
  expect(within(todayButton()).getByText(scheme === 'dark' ? '1 of 1 due completed' : '1/1')).toBeOnTheScreen();

  await user.press(historicalButton());
  expect(screen.getByRole('header', { name: plannerDateLabel('2026-12-26') })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Next month' })).toBeNull();
  expect(screen.getByLabelText('Practice, Done')).toBeOnTheScreen();
  expect(screen.getByLabelText('Old practice, Archived check-in')).toBeOnTheScreen();
  await press('Back to month');
  expect(historicalButton()).toBeSelected();

  await user.press(dateButton('2026-12-31', '1 upcoming'));
  expect(screen.getByLabelText('Practice, Upcoming')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Practice, Missed')).toBeNull();
  await press('Back to month');
  await press('Next month');
  expect(screen.getByRole('header', { name: monthLabel(2027, 0) })).toBeOnTheScreen();
  expect(screen.getByText('0 of 0 due completed')).toBeOnTheScreen();
  expect(screen.getByText('8 scheduled')).toBeOnTheScreen();
  expect(firstJanuaryButton()).toBeSelected();
  await user.press(firstJanuaryButton());
  expect(screen.getByText('No habits scheduled.')).toBeOnTheScreen();
  await press('Back to month');
  await press('Previous month');
  expect(screen.getByText('2 of 5 due completed')).toBeOnTheScreen();
  await press('Previous month');
  await press('This month');
  expect(todayButton()).toBeSelected();
  await press('Done');
  expect(screen.queryByRole('header', { name: 'Month overview' })).toBeNull();
  expect(screen.getByRole('header', { name: 'Weekly review' })).toBeOnTheScreen();
  expect(screen.getByLabelText(habitWeekLabel(new Date(), -1))).toBeOnTheScreen();
});

test.each(appThemes)('logs a quantity habit, edits its increment and target, and reads undo and archived history in $name', async ({ scheme }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  jest.spyOn(ReactNative.Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 2, fontScale: 1 });
  jest.useFakeTimers({ now: new Date(2026, 11, 30, 12) });
  const today = '2026-12-30';
  const todayLabel = new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const saveHabit = jest.mocked(localCheckIns.saveHabit);
  const saveQuantity = jest.mocked(localCheckIns.saveQuantity);
  let quantityEntries: QuantityEntries = new Map();
  let habits = presetHabits;
  saveHabit.mockImplementationOnce(async ({ id, label, from, weekdayMask, quantity }) => {
    expect(quantity).toEqual({ target: 2500, unit: 'L', increment: 1250 });
    habits = [...habits, { id, label, archived: false, quantity, schedule: [{ from, weekdayMask, target: quantity?.target }] }];
    return habits;
  });
  saveHabit.mockImplementationOnce(async ({ id, from, weekdayMask, quantity }) => {
    expect(quantity).toEqual({ target: 4000, unit: 'L', increment: 500 });
    habits = habits.map((habit) => habit.id === id
      ? { ...habit, quantity, schedule: [...habit.schedule, { from, weekdayMask, target: quantity?.target }] }
      : habit);
    return habits;
  });
  const persist: typeof localCheckIns.saveQuantity = async ({ dateKey, habitId, entry }) => {
    quantityEntries = setQuantityEntry(quantityEntries, dateKey, habitId, entry);
  };
  saveQuantity.mockImplementationOnce(persist).mockImplementationOnce(persist).mockImplementationOnce(persist);
  jest.mocked(localCheckIns.changeHabitLifecycle).mockImplementationOnce(async ({ action, id }) => {
    expect(action).toBe('archive');
    habits = habits.map((habit) => habit.id === id ? { ...habit, archived: true } : habit);
    return { data: { habits, checkIns: mockSavedCheckIns, quantityEntries } };
  });
  await renderRouter('./src/app');
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  const enter = async (name: string, text: string) => { await fireEvent.changeText(screen.getByLabelText(name), text); };
  const readAmount = (progress: string, status: string) => screen.getByLabelText(`Water, ${todayLabel}, ${progress}, ${status}`);
  const addAmount = (value: string) => press(`Add ${value} L, Water, ${todayLabel}`);

  await press('Manage habits');
  await press('Add habit');
  await user.press(screen.getByRole('radio', { name: 'Quantity' }));
  await enter('Habit name', 'Water');
  await enter('Quantity unit', 'L');
  await enter('Daily target', '2.5');
  await enter('Amount per tap', '1,25');
  await press('Save habit');
  expect(screen.getAllByRole('checkbox')).toHaveLength(28);
  expect(screen.getAllByRole('button', { name: /^Water, / })).toHaveLength(7);
  expect(readAmount('0 of 2.5 L', 'Open')).toBeOnTheScreen();
  await user.press(readAmount('0 of 2.5 L', 'Open'));
  await addAmount('1.25');
  expect(readAmount('1.25 of 2.5 L', 'Partial')).toBeOnTheScreen();
  await addAmount('1.25');
  expect(readAmount('2.5 of 2.5 L', 'Done')).toBeOnTheScreen();
  await press('Back to week');
  expect(within(readAmount('2.5 of 2.5 L', 'Done')).getByText('2.5/2.5')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Return to today' })).toBeNull();
  await press('Review week');
  expect(screen.getByRole('button', { name: 'Water history, 1 of 1 due days completed' })).toBeOnTheScreen();
  await press('Back to habits');

  await press('Manage habits');
  await press('Edit Water');
  expect(screen.queryByLabelText('Quantity unit')).toBeNull();
  await enter('Daily target', '4');
  await enter('Amount per tap', '0.5');
  await press('Save habit');
  await user.press(readAmount('2.5 of 2.5 L', 'Done'));
  expect(screen.getByRole('button', { name: `Add 0.5 L, Water, ${todayLabel}` })).toBeEnabled();
  await press(`Undo last amount, Water, ${todayLabel}`);
  expect(readAmount('1.25 of 2.5 L', 'Partial')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: `Undo last amount, Water, ${todayLabel}` })).toBeNull();
  expect(saveQuantity.mock.calls.at(-1)?.[0].entry).toMatchObject({ amount: 1250, previousAmount: null });

  await press('Back to week');
  await press('Month overview');
  await press(`${plannerDateLabel(today)}, today, 0 of 5 due completed`);
  expect(screen.getByLabelText('Water, 1.25 of 2.5 L, Partial')).toBeOnTheScreen();
  await press('Done');
  await press('Manage habits');
  await press('Edit Water');
  await press('Archive habit');
  await press('Month overview');
  await press(`${plannerDateLabel(today)}, today, 0 of 4 due completed`);
  expect(screen.getByLabelText('Water, 1.25 of 2.5 L, Archived check-in')).toBeOnTheScreen();
});

test('opens earlier quantity progress in the week, and retries and undoes on the same date', async () => {
  jest.spyOn(ReactNative.Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 2, fontScale: 1 });
  const now = new Date(2027, 0, 1, 12);
  jest.useFakeTimers({ now });
  const earlier = weekFor(now, 0)[1];
  const spokenDate = (date: Date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const earlierLabel = spokenDate(earlier.date);
  const todayLabel = spokenDate(now);
  const habit = {
    id: 'water', label: 'Water', archived: false, quantity: { unit: 'L', increment: 1250 },
    schedule: [{ from: '2026-12-01', weekdayMask: 127, target: 2500 }, { from: '2027-01-01', weekdayMask: 127, target: 4000 }],
  };
  const todayEntry = { amount: 2500, previousAmount: 1250, revision: 'q-today' };
  let quantityEntries = setQuantityEntry(new Map(), '2027-01-01', habit.id, todayEntry);
  quantityEntries = setQuantityEntry(quantityEntries, earlier.key, habit.id, { amount: 1250, previousAmount: 0, revision: 'q-earlier' });
  jest.mocked(localCheckIns.load).mockResolvedValueOnce({ habits: [...presetHabits, habit], checkIns: new Map(), quantityEntries });
  const saveQuantity = jest.mocked(localCheckIns.saveQuantity);
  const persist: typeof localCheckIns.saveQuantity = async ({ dateKey, habitId, entry }) => {
    quantityEntries = setQuantityEntry(quantityEntries, dateKey, habitId, entry);
  };
  saveQuantity.mockRejectedValueOnce(new Error('Write interrupted')).mockImplementationOnce(persist).mockImplementationOnce(persist);
  await renderRouter('./src/app');
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  const earlierProgress = `Water, ${earlierLabel}, 1.25 of 2.5 L, Partial`;
  const earlierDone = `Water, ${earlierLabel}, 2.5 of 2.5 L, Done`;
  const addEarlier = `Add 1.25 L, Water, ${earlierLabel}`;
  expect(screen.getByRole('header', { name: habitWeekLabel(now, 0) })).toBeOnTheScreen();
  expect(within(screen.getByRole('button', { name: earlierProgress })).getByText('1.25/2.5')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: `Water, ${todayLabel}, 2.5 of 4 L, Partial` })).toBeOnTheScreen();
  await press(earlierProgress);
  expect(screen.getByRole('header', { name: 'Water' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: `Add 1.25 L, Water, ${todayLabel}` })).toBeNull();
  await press(addEarlier);
  const failed = saveQuantity.mock.calls.at(-1)?.[0];
  expect(failed).toMatchObject({ dateKey: earlier.key, habitId: habit.id, expectedRevision: 'q-earlier', entry: { amount: 2500, previousAmount: 1250 } });
  expect(screen.getByLabelText(earlierProgress)).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: addEarlier })).toBeDisabled();
  await press('Retry save');
  expect(saveQuantity).toHaveBeenLastCalledWith(failed);
  expect(screen.getByLabelText(earlierDone)).toBeOnTheScreen();
  await press('Back to week');
  await press(earlierDone);
  await press(`Undo last amount, Water, ${earlierLabel}`);
  expect(quantityEntries.get(earlier.key)?.get(habit.id)).toMatchObject({ amount: 1250, previousAmount: null });
  expect(quantityEntries.get('2027-01-01')?.get(habit.id)).toEqual(todayEntry);
  await press('Back to week');
  expect(screen.getByRole('button', { name: earlierProgress })).toBeOnTheScreen();
  const upcoming = weekFor(now, 0)[6];
  await press(`Water, ${spokenDate(upcoming.date)}, 0 of 4 L, Upcoming`);
  expect(screen.queryByRole('button', { name: /^Add .*Water/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Undo last amount/ })).toBeNull();
});

test.each([1, 2])('returns to the quantity cell’s original week after midnight at %sx text', async (fontScale) => {
  const dimensions = jest.spyOn(ReactNative.Dimensions, 'get')
    .mockReturnValue({ width: 390, height: 844, scale: 2, fontScale: 1 });
  const dimensionChanges = jest.spyOn(ReactNative.Dimensions, 'addEventListener');
  const now = new Date(2026, 11, 27, 23, 59);
  jest.useFakeTimers({ now });
  const sunday = weekFor(now, 0)[6];
  const dateLabel = sunday.date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const habit = {
    id: 'water', label: 'Water', archived: false, quantity: { unit: 'L', increment: 1250 },
    schedule: [{ from: '2026-12-01', weekdayMask: 127, target: 2500 }],
  };
  jest.mocked(localCheckIns.load).mockResolvedValueOnce({ habits: [...presetHabits, habit], checkIns: new Map() });
  const saveQuantity = jest.mocked(localCheckIns.saveQuantity);
  await renderRouter('./src/app');
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  await press(`Water, ${dateLabel}, 0 of 2.5 L, Open`);
  if (fontScale === 2) {
    const window = { width: 320, height: 640, scale: 2, fontScale };
    dimensions.mockReturnValue(window);
    await act(() => {
      for (const [, listener] of dimensionChanges.mock.calls) listener({ window, screen: window });
    });
  }
  await act(() => { jest.advanceTimersByTime(120_000); });
  expect(screen.getByText('Monday, 28 December')).toBeOnTheScreen();
  await press(`Add 1.25 L, Water, ${dateLabel}`);
  expect(saveQuantity).toHaveBeenLastCalledWith(expect.objectContaining({
    dateKey: sunday.key, habitId: habit.id, entry: expect.objectContaining({ amount: 1250, previousAmount: 0 }),
  }));
  expect(screen.getByLabelText(`Water, ${dateLabel}, 1.25 of 2.5 L, Partial`)).toBeOnTheScreen();
  await press('Back to week');
  expect(screen.getByRole('header', { name: habitWeekLabel(now, 0) })).toBeOnTheScreen();
  if (fontScale === 2) {
    expect(screen.getByRole('header', { name: plannerDateLabel(sunday.key) })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: `Undo last amount, Water, ${dateLabel}` })).toBeEnabled();
  } else {
    expect(screen.getByRole('button', { name: `Water, ${dateLabel}, 1.25 of 2.5 L, Partial` })).toBeOnTheScreen();
  }
  await press('Return to this week');
  expect(screen.getByRole('header', { name: habitWeekLabel(new Date(), 0) })).toBeOnTheScreen();
});

test.each(appThemes)('keeps day controls and separate history links in the compact Habits week in $name', async ({ scheme, palette }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  jest.spyOn(ReactNative.Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 2 });
  const now = new Date(2026, 11, 27, 12);
  jest.useFakeTimers({ now });
  const habit = {
    id: 'water', label: 'Water', archived: false, quantity: { unit: 'L', increment: 1250 },
    schedule: [{ from: '2026-12-01', weekdayMask: 127, target: 2500 }],
  };
  jest.mocked(localCheckIns.load).mockResolvedValueOnce({ habits: [...presetHabits, habit], checkIns: new Map() });
  await renderRouter('./src/app');
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  const todayLabel = plannerDateLabel('2026-12-27');
  const mondayLabel = plannerDateLabel('2026-12-28');
  const shortDate = (date: Date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const sunday = shortDate(now);
  const monday = shortDate(new Date(2026, 11, 28, 12));
  expect(screen.getByRole('header', { name: habitWeekLabel(now, 0) })).toHaveStyle({ color: palette.text });
  expect(screen.getByRole('header', { name: `Today, ${todayLabel}` })).toBeOnTheScreen();
  expect(screen.getAllByRole('checkbox')).toHaveLength(4);
  expect(screen.getByRole('button', { name: `Add 1.25 L, Water, ${sunday}` })).toBeEnabled();
  expect(within(screen.getByRole('button', { name: 'Stretch history' })).getByText('Stretch'))
    .toHaveStyle({ textDecorationLine: 'underline' });
  expect(screen.getByRole('checkbox', { name: `Stretch, ${sunday}, Open` })).toBeEnabled();
  await press('Next day');
  expect(screen.getByRole('header', { name: habitWeekLabel(now, 1) })).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: mondayLabel })).toBeOnTheScreen();
  expect(screen.getByLabelText(`Water, ${monday}, 0 of 2.5 L, Upcoming`)).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /^Add .*Water/ })).toBeNull();
  await press('Water history');
  expect(screen.getByRole('header', { name: 'Water' })).toBeOnTheScreen();
  expect(screen.getByLabelText(habitWeekLabel(now, 1))).toBeOnTheScreen();
  await press('All habits');
  expect(screen.getByRole('header', { name: mondayLabel })).toBeOnTheScreen();
  await press('Previous day');
  expect(screen.getByRole('header', { name: `Today, ${todayLabel}` })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Return to today' })).toBeNull();
});

test('opts in to device habit reminders and changes or turns them off after permission denial', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 30, 12) });
  await renderRouter('./src/app');
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  const enterTime = async (text: string) => { await fireEvent.changeText(screen.getByLabelText('Reminder time'), text); };
  await press('Manage habits');
  await press('Habit reminders');
  expect(screen.getByRole('header', { name: 'Habit reminders' })).toBeOnTheScreen();
  expect(await screen.findByText('Reminders are off.')).toBeOnTheScreen();
  expect(mockHabitReminderRequests).toEqual([]);
  await enterTime('25:00');
  await press('Enable reminders');
  expect(screen.getByRole('alert')).toHaveTextContent('Enter a time like 08:30 or 19:00.');
  expect(mockHabitReminderRequests).toEqual([]);

  await enterTime('18:30');
  await press('Enable reminders');
  expect(await screen.findByText('Notifications are off in device settings. Allow them there, then try again.')).toBeOnTheScreen();
  expect(mockHabitReminderRequests).toEqual([true]);
  expect(mockHabitReminderQueue.size).toBe(0);

  mockHabitReminderPermission = true;
  await press('Enable reminders');
  expect(await screen.findByText('Reminders are on at 18:30.')).toBeOnTheScreen();
  expect(mockHabitReminderQueue.size).toBe(35);
  await enterTime('17:45');
  await press('Save reminder time');
  expect(await screen.findByText('Reminders are on at 17:45.')).toBeOnTheScreen();
  expect(mockHabitReminderQueue.size).toBe(35);
  expect([...mockHabitReminderQueue.values()].every((date) => date.getHours() === 17 && date.getMinutes() === 45)).toBe(true);

  await press('Turn off reminders');
  expect(await screen.findByText('Reminders are off.')).toBeOnTheScreen();
  expect(mockHabitReminderQueue.size).toBe(0);
  await press('Done');
  expect(screen.getByRole('header', { name: 'Manage habits' })).toBeOnTheScreen();
});

test.each(appThemes)('logs known nutrients and repeats a favorite with one tap in the picker in $name', async ({ scheme, palette }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  await renderRouter('./src/app');
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  await press('Nutrition');
  expect(screen).toHavePathname('/nutrition');
  expect(screen.getByRole('header', { name: 'Nutrition' })).toHaveStyle({ color: palette.text });
  await screen.findByText('No food logged');
  await press('Add food');
  await press('Create food');
  await press('Enter known totals');
  await press('Log meal');
  expect(screen.getByRole('alert')).toBeOnTheScreen();
  await fireEvent.changeText(screen.getByLabelText('Meal name'), 'Krapao');
  for (const [label, value] of [['Energy (kcal)', '670.25'], ['Protein (g)', '38.3'], ['Carbs (g)', '80'], ['Fat (g)', '22']]) {
    await fireEvent.changeText(screen.getByLabelText(label), value);
  }
  await user.press(screen.getByRole('checkbox'));
  await press('Log meal');
  expect(await screen.findByText('Krapao')).toBeOnTheScreen();
  await press('Add food');
  await press('Add Krapao');
  expect(await screen.findAllByText('Krapao')).toHaveLength(2);
  expect([...mockMealRows.values()].map(({ nutrients }) => nutrients)).toEqual([[670.25, 38.3, 80, 22], [670.25, 38.3, 80, 22]]);
});

test.each(appThemes)('searches favorites and unique recents and repeats the exact meal on the selected day in $name', async ({ scheme }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  jest.useFakeTimers({ now: new Date(2027, 0, 2, 12) });
  const meal: Meal = { name: 'Rice bowl', nutrients: [400, 25, 50, 10] };
  mockMealFavorites.set('favorite', { ...meal, id: 'favorite' });
  mockMealRows.set('first', { ...meal, id: 'first', dateKey: '2026-12-31' });
  mockMealRows.set('tea', { id: 'tea', name: 'Tea', nutrients: [0, 0, 0, 0], dateKey: '2027-01-01' });
  mockMealRows.set('repeat', { ...meal, id: 'repeat', dateKey: '2026-12-30' });
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));

  await press('Add food');
  const search = screen.getByLabelText('Search foods');
  expect(screen.getByRole('header', { name: 'Favorites' })).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Recent' })).toBeOnTheScreen();
  expect(screen.getAllByRole('button', { name: /^Repeat / }).map(({ props }) => props.accessibilityLabel))
    .toEqual(['Repeat Rice bowl', 'Repeat Tea']);
  await fireEvent.changeText(search, ' RICE BOWL ');
  expect(screen.queryByRole('button', { name: 'Repeat Tea' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Add Rice bowl' })).toBeOnTheScreen();
  await press('Repeat Rice bowl');
  expect(await screen.findByRole('button', { name: 'Meal details, Rice bowl' })).toBeOnTheScreen();
  expect(localNutrition.log).toHaveBeenLastCalledWith(expect.any(String), '2027-01-02', meal, false);
});

test.each(appThemes)('distinguishes recent portions with the same name and energy in $name', async ({ scheme }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  jest.useFakeTimers({ now: new Date(2027, 0, 2, 12) });
  const meal: Meal = { name: 'Rice pudding', nutrients: [80, 1, 16, 1],
    source: { dataset: 'usda-fndds-2021-2023', fdcId: 2708806, grams: 55, edited: true } };
  mockMealRows.set('small', { ...meal, id: 'small', dateKey: '2026-12-31' });
  mockMealRows.set('large', { ...meal, source: { ...meal.source!, grams: 110 }, id: 'large', dateKey: '2027-01-01' });
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = async (name: string | RegExp) => user.press(await screen.findByRole('button', { name }));

  await press('Add food');
  expect(screen.getByRole('button', { name: /Repeat Rice pudding, 110 g source portion · 80 kcal/ }))
    .toHaveTextContent(/110 g source portion/);
  expect(screen.getByRole('button', { name: /Repeat Rice pudding, 55 g source portion · 80 kcal/ }))
    .toHaveTextContent(/55 g source portion/);
  await press(/Repeat Rice pudding, 55 g source portion/);
  expect(await screen.findByRole('button', { name: 'Meal details, Rice pudding' })).toBeOnTheScreen();
  expect(localNutrition.log).toHaveBeenLastCalledWith(expect.any(String), '2027-01-02', meal, false);
});

test.each(appThemes)('reopens a favorite recipe and protects changes on Back and Cancel in $name', async ({ scheme }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  const recipe: MealEntry = { id: 'porridge', name: 'Porridge', nutrients: [190, 6.5, 34, 3.5],
    parts: [{ name: 'Oats', grams: 50, referenceGrams: 100, nutrients: [380, 13, 68, 7] }] };
  mockMealFavorites.set(recipe.id, recipe);
  mockMealFavorites.set('tea', { id: 'tea', name: 'Tea', nutrients: [0, 0, 0, 0] });
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));

  await press('Add food');
  await press('My recipes');
  expect(screen.queryByRole('button', { name: 'Open recipe, Tea' })).toBeNull();
  await press('Open recipe, Porridge');
  expect(screen.getByText('Total 190 kcal')).toBeOnTheScreen();
  await press('‹ Back');
  expect(screen.getByRole('header', { name: 'My recipes' })).toBeOnTheScreen();
  await press('Open recipe, Porridge');
  await press('Adjust Oats, 50 g');
  await fireEvent.changeText(screen.getByLabelText('Ingredient grams'), '75');
  await press('Update weight');
  await fireEvent.changeText(screen.getByLabelText('Recipe name'), 'Extra oats');
  await press('‹ Back');
  expect(screen.getByRole('header', { name: 'Discard recipe changes?' })).toBeOnTheScreen();
  await press('Keep editing');
  expect(screen.getByLabelText('Recipe name')).toHaveDisplayValue('Extra oats');
  expect(screen.getByRole('button', { name: 'Adjust Oats, 75 g' })).toBeOnTheScreen();
  expect(screen.getByText('Total 285 kcal')).toBeOnTheScreen();
  await press('Cancel');
  expect(screen.getByRole('header', { name: 'Discard recipe changes?' })).toBeOnTheScreen();
  await press('Discard');
  expect(screen.getByRole('header', { name: 'Nutrition' })).toBeOnTheScreen();
  expect(mockMealRows.size).toBe(0);

  await press('Add food');
  await press('My recipes');
  await press('Open recipe, Porridge');
  expect(screen.getByLabelText('Recipe name')).toHaveDisplayValue('Porridge');
  expect(screen.getByRole('button', { name: 'Adjust Oats, 50 g' })).toBeOnTheScreen();
  await press('Log once');
  expect(await screen.findByRole('button', { name: 'Meal details, Porridge' })).toBeOnTheScreen();
  expect(mockMealFavorites.get(recipe.id)).toEqual(recipe);
});

test('builds a recipe from Create food and returns there after discarding changes on Back', async () => {
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await press('Add food');
  await press('Create food');
  await press('Build from ingredients');
  expect(screen.getByRole('header', { name: 'Weigh ingredients' })).toBeOnTheScreen();
  await fireEvent.changeText(screen.getByLabelText('Recipe name'), 'New recipe');
  await press('‹ Back');
  await press('Discard');
  expect(screen.getByRole('header', { name: 'Create food' })).toBeOnTheScreen();
  await press('Build from ingredients');
  expect(screen.getByLabelText('Recipe name')).toHaveDisplayValue('');
  expect(mockMealRows.size).toBe(0);
});

test.each(['Retry save', 'Discard'])('locks Android Back while writing and safely handles %s after a possibly committed recipe', async (action) => {
  jest.replaceProperty(ReactNative.Platform, 'OS', 'android');
  const back = jest.spyOn(ReactNative.BackHandler, 'addEventListener');
  const log = jest.mocked(localNutrition.log);
  const save = log.getMockImplementation()!;
  log.mockClear();
  let finishWrite!: () => void;
  const writeAcknowledgement = new Promise<void>((resolve) => { finishWrite = resolve; });
  log.mockImplementationOnce(async (...args) => {
    await save(...args);
    await writeAcknowledgement;
    throw new Error('Lost write acknowledgement');
  });
  mockMealFavorites.set('porridge', { id: 'porridge', name: 'Porridge', nutrients: [190, 6.5, 34, 3.5],
    parts: [{ name: 'Oats', grams: 50, referenceGrams: 100, nutrients: [380, 13, 68, 7] }] });
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await press('Add food');
  await press('My recipes');
  await press('Open recipe, Porridge');
  await press('Log once');
  const original = log.mock.lastCall;
  expect(original).toBeDefined();
  expect(screen.getByRole('button', { name: '‹ Back' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  const hardwareBack = back.mock.lastCall?.[1];
  expect(hardwareBack).toBeDefined();
  await act(() => { expect(hardwareBack?.({ type: 'hardwareBackPress', timeStamp: 0 })).toBe(true); });
  expect(screen.getByRole('header', { name: 'Weigh ingredients' })).toBeOnTheScreen();
  expect(screen.queryByRole('header', { name: 'Discard recipe changes?' })).toBeNull();
  await act(() => { finishWrite(); });

  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not confirm this meal was saved/);
  expect(screen.getByLabelText('Recipe name')).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Log once' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Save favorite and log' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Retry save' })).toBeEnabled();
  await press('Cancel');
  expect(screen.getByText(/The meal may already be logged/)).toBeOnTheScreen();
  if (action === 'Retry save') await press('Keep editing');
  await press(action);
  expect(await screen.findAllByRole('button', { name: 'Meal details, Porridge' })).toHaveLength(1);
  expect(log).toHaveBeenCalledTimes(action === 'Retry save' ? 2 : 1);
  expect(log).toHaveBeenLastCalledWith(...original!);
  expect(mockMealRows.size).toBe(1);
});

test.each(appThemes)('retries the exact unconfirmed meal and reconciles an unconfirmed one-tap repeat on Cancel in $name', async ({ scheme }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  const log = jest.mocked(localNutrition.log);
  const save = log.getMockImplementation()!;
  log.mockImplementationOnce(async (...args) => {
    await save(...args);
    throw new Error('Lost write acknowledgement');
  });
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await press('Add food');
  await press('Create food');
  await press('Enter known totals');
  for (const [label, value] of [['Meal name', 'Rice bowl'], ['Energy (kcal)', '400'], ['Protein (g)', '32'], ['Carbs (g)', '40'], ['Fat (g)', '12']]) {
    await fireEvent.changeText(screen.getByLabelText(label), value);
  }
  await user.press(screen.getByRole('checkbox'));
  await press('Log meal');
  const original = log.mock.lastCall;
  await fireEvent.changeText(screen.getByLabelText('Meal name'), 'Edited rice bowl');
  await press('Log meal');
  expect(mockMealRows.size).toBe(1);
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not confirm this meal was saved\./);
  expect(screen.getByLabelText('Meal name')).toBeDisabled();
  expect(screen.getByRole('checkbox')).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Log meal' })).toBeDisabled();
  await press('Retry save');
  expect(log.mock.lastCall).toEqual(original);
  expect(await screen.findAllByRole('button', { name: 'Meal details, Rice bowl' })).toHaveLength(1);
  expect(mockMealRows.size).toBe(1);

  log.mockImplementationOnce(async (...args) => {
    await save(...args);
    throw new Error('Lost write acknowledgement');
  });
  await press('Add food');
  await press('Add Rice bowl');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not confirm this meal was saved\./);
  expect(screen.getByRole('button', { name: 'Add Rice bowl' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Create food' })).toBeDisabled();
  await press('Cancel');
  expect(await screen.findAllByRole('button', { name: 'Meal details, Rice bowl' })).toHaveLength(2);
  expect(mockMealFavorites.size).toBe(1);
  expect(screen.queryByRole('alert')).toBeNull();
});

test.each(['Cancel', 'Retry save'])('shows the original Nutrition day when using %s for an unconfirmed meal after midnight', async (action) => {
  jest.useFakeTimers({ now: new Date(2026, 11, 30, 23, 59) });
  const log = jest.mocked(localNutrition.log);
  const save = log.getMockImplementation()!;
  const priorCalls = log.mock.calls.length;
  log.mockImplementationOnce(async (...args) => {
    await save(...args);
    throw new Error('Lost write acknowledgement');
  });
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await press('Add food');
  await press('Create food');
  await press('Enter known totals');
  for (const [label, value] of [['Meal name', 'Late dinner'], ['Energy (kcal)', '400'], ['Protein (g)', '32'], ['Carbs (g)', '40'], ['Fat (g)', '12']]) {
    await fireEvent.changeText(screen.getByLabelText(label), value);
  }
  await press('Log meal');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not confirm this meal was saved\./);
  const original = log.mock.lastCall;
  await act(() => { jest.advanceTimersByTime(120_000); });
  expect(localNutrition.listMeals).toHaveBeenLastCalledWith('2026-12-31');
  await press(action);
  expect(await screen.findByRole('button', { name: '2026-12-30' })).toBeOnTheScreen();
  expect(await screen.findAllByRole('button', { name: 'Meal details, Late dinner' })).toHaveLength(1);
  expect(localNutrition.listMeals).toHaveBeenLastCalledWith('2026-12-30');
  expect(log).toHaveBeenCalledTimes(priorCalls + (action === 'Cancel' ? 1 : 2));
  expect(log.mock.lastCall).toEqual(original);
  expect([...mockMealRows.values()]).toEqual([expect.objectContaining({ dateKey: '2026-12-30', name: 'Late dinner' })]);
});

test('keeps ingredient validation editable and refreshes an unconfirmed committed ingredient on Cancel', async () => {
  const saveIngredient = jest.mocked(localNutrition.saveIngredient);
  const save = saveIngredient.getMockImplementation()!;
  saveIngredient.mockImplementationOnce(async (...args) => {
    await save(...args);
    throw new Error('Lost write acknowledgement');
  });
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await press('Add food');
  await press('Create food');
  await press('Create ingredient');
  await press('Save ingredient');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Enter a meal name/);
  expect(screen.getByLabelText('Ingredient name')).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Retry save' })).toBeNull();
  for (const [label, value] of [['Ingredient name', 'Rice'], ['Reference weight (g)', '100'], ['Energy (kcal)', '150'], ['Protein (g)', '2'], ['Carbs (g)', '29'], ['Fat (g)', '1']]) {
    await fireEvent.changeText(screen.getByLabelText(label), value);
  }
  jest.mocked(localNutrition.newId).mockRejectedValueOnce(new Error('Could not allocate an ID'));
  await press('Save ingredient');
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save ingredient. Try again.');
  expect(screen.getByLabelText('Ingredient name')).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Retry save' })).toBeNull();
  expect(mockIngredients.size).toBe(0);

  await press('Save ingredient');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not confirm this ingredient was saved\./);
  expect(screen.getByLabelText('Reference weight (g)')).toBeDisabled();
  await press('Cancel');
  expect(await screen.findByRole('header', { name: 'Create food' })).toBeOnTheScreen();
  expect(await screen.findByText('Rice · 100 g reference')).toBeOnTheScreen();
  expect(mockIngredients.size).toBe(1);
});

test('returns to the intact recipe with the refreshed pantry when canceling an unconfirmed ingredient', async () => {
  mockIngredients.set('oats', { id: 'oats', name: 'Oats', referenceGrams: 100, nutrients: [380, 13, 68, 7] });
  const saveIngredient = jest.mocked(localNutrition.saveIngredient);
  const save = saveIngredient.getMockImplementation()!;
  saveIngredient.mockImplementationOnce(async (...args) => {
    await save(...args);
    throw new RangeError('Unexpected persistence failure');
  });
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await press('Add food');
  await press('My recipes');
  await press('Build from ingredients');
  await fireEvent.changeText(screen.getByLabelText('Recipe name'), 'Porridge');
  await press('Add ingredient');
  await fireEvent.changeText(screen.getByLabelText('Amount (g)'), '50');
  await press('Add to recipe');
  expect(screen.queryByLabelText('Amount (g)')).toBeNull();
  await press('Create ingredient');
  for (const [label, value] of [['Ingredient name', 'Banana'], ['Reference weight (g)', '100'], ['Energy (kcal)', '90'], ['Protein (g)', '1'], ['Carbs (g)', '23'], ['Fat (g)', '0']]) {
    await fireEvent.changeText(screen.getByLabelText(label), value);
  }
  await press('Save ingredient');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not confirm this ingredient was saved\./);
  await press('Cancel');
  expect(await screen.findByRole('header', { name: 'Weigh ingredients' })).toBeOnTheScreen();
  expect(screen.getByLabelText('Recipe name')).toHaveDisplayValue('Porridge');
  expect(screen.getByText('Oats · 50 g')).toBeOnTheScreen();
  expect(await screen.findByRole('radio', { name: /Banana/ })).toBeOnTheScreen();
  await press('Save favorite and log');
  expect(await screen.findByRole('button', { name: 'Meal details, Porridge' })).toBeOnTheScreen();
  expect([...mockMealRows.values()][0].nutrients).toEqual([190, 6.5, 34, 3.5]);
});

async function chooseDayParts(press: (name: string) => Promise<unknown>, choices: { Year?: string; Month?: string; Day?: string }) {
  for (const [part, option] of Object.entries(choices)) {
    await press(part);
    await press(option);
  }
}

test('opens a leap day in Nutrition and keeps the original day when backing out of a year change', async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 4, 12) });
  mockMealRows.set('leap', { id: 'leap', dateKey: '2024-02-29', name: 'Late lunch', nutrients: [430, 21, 50, 16] });
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await press('Today');
  await chooseDayParts(press, { Year: '2025', Month: 'February' });
  await press('Day');
  expect(screen.queryByRole('button', { name: '29' })).toBeNull();
  await press('28');
  expect(mockMealRows.size).toBe(1);
  await chooseDayParts(press, { Year: '2024', Day: '29' });
  expect(screen.getByText(new Date(2024, 1, 29).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }))).toBeOnTheScreen();
  await press('View day');
  expect(await screen.findByRole('button', { name: 'Meal details, Late lunch' })).toBeOnTheScreen();
  expect(localNutrition.listMeals).toHaveBeenLastCalledWith('2024-02-29');
  await press('2024-02-29');
  await chooseDayParts(press, { Year: '2025' });
  expect(screen.getByRole('button', { name: 'Day' })).toHaveAccessibilityValue({ text: '28' });
  await press('‹ Back');
  expect(await screen.findByRole('button', { name: 'Meal details, Late lunch' })).toBeOnTheScreen();
  expect(localNutrition.listMeals).toHaveBeenLastCalledWith('2024-02-29');
});

test('undo retries the same logged food and date across midnight while keeping the favorite and earlier serving', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 30, 23, 59) });
  const favorite = { id: 'original-food', name: 'Yogurt', nutrients: [160, 15, 16, 4] } satisfies MealEntry;
  mockMealFavorites.set(favorite.id, favorite);
  mockMealRows.set(favorite.id, { ...favorite, dateKey: '2026-12-30' });
  const remove = jest.mocked(localNutrition.removeLog);
  const originalRemove = remove.getMockImplementation()!;
  remove.mockImplementationOnce(async (...args) => {
    await originalRemove(...args);
    throw new Error('Lost undo acknowledgement');
  });
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await press('Add food');
  await press('Add Yogurt');
  expect(await screen.findByText('Daily total · 320 kcal')).toBeOnTheScreen();
  const id = jest.mocked(localNutrition.log).mock.lastCall?.[0];
  await act(() => { jest.advanceTimersByTime(120_000); });
  await press('Undo');
  expect(screen.getByRole('alert')).toHaveTextContent('Could not undo this food log. Try again.');
  expect(remove).toHaveBeenLastCalledWith(id, '2026-12-30', expect.objectContaining({ name: 'Yogurt' }));
  const attempted = remove.mock.lastCall;
  await press('Undo');
  expect(remove.mock.lastCall).toEqual(attempted);
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  expect([...mockMealRows.keys()]).toEqual([favorite.id]);
  expect(mockMealFavorites.get(favorite.id)).toEqual(favorite);
});

test('creates a private ingredient with nutrient amounts for a positive reference weight', async () => {
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  await press('Add food');
  await press('Create food');
  await press('Create ingredient');
  for (const [label, value] of [['Ingredient name', 'Nut butter'], ['Energy (kcal)', '190.5'], ['Protein (g)', '7.25'],
    ['Carbs (g)', '7'], ['Fat (g)', '16'], ['Reference weight (g)', '0']]) {
    await fireEvent.changeText(screen.getByLabelText(label), value);
  }
  await press('Save ingredient');
  expect(screen.getByRole('alert')).toHaveTextContent('Enter a reference weight greater than zero.');
  expect(mockIngredients.size).toBe(0);
  await fireEvent.changeText(screen.getByLabelText('Reference weight (g)'), '32.5');
  await press('Save ingredient');
  expect(await screen.findByText(/Nut butter · .* g reference/)).toBeOnTheScreen();
  expect(mockMealRows.size).toBe(0);
});

test('adds weighed ingredients to a recipe and starts the next recipe empty', async () => {
  mockIngredients.set('yogurt', { id: 'yogurt', name: 'Yogurt', referenceGrams: 100, nutrients: [90, 9, 4, 4] });
  mockIngredients.set('berries', { id: 'berries', name: 'Berries', referenceGrams: 100, nutrients: [32, 0.7, 7.7, 0.3] });
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  const build = async (name: string) => {
    await press('Add food');
    await press('My recipes');
    await press('Build from ingredients');
    expect(screen.getByRole('button', { name: 'Save favorite and log' })).toBeDisabled();
    await fireEvent.changeText(screen.getByLabelText('Recipe name'), name);
  };
  const add = async (ingredient: string, grams: string) => {
    await press('Add ingredient');
    await user.press(screen.getByRole('radio', { name: new RegExp(ingredient) }));
    await fireEvent.changeText(screen.getByLabelText('Amount (g)'), grams);
    await press('Add to recipe');
    expect(screen.queryByLabelText('Amount (g)')).toBeNull();
  };
  await build('Smoothie One');
  await add('Yogurt', '150');
  await add('Berries', '25');
  await press('Save favorite and log');
  expect(await screen.findByText('Smoothie One')).toBeOnTheScreen();
  await build('Smoothie Two');
  await add('Berries', '50');
  await press('Save favorite and log');
  expect(await screen.findByText('Smoothie Two')).toBeOnTheScreen();
  expect([...mockMealFavorites.values()].map(({ nutrients }) => nutrients)).toEqual([[143, 13.675, 7.925, 6.075], [16, 0.35, 3.85, 0.15]]);
});

test('jumps across a month boundary, edits Nutrition targets and returns to Today', async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 2, 12) });
  mockMealRows.set('past', { id: 'past', dateKey: '2026-12-31', name: 'Dinner', nutrients: [900, 50, 70, 20] });
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  await press('Today');
  await chooseDayParts(press, { Year: '2026', Month: 'December', Day: '31' });
  await press('View day');
  expect(await screen.findByText('Dinner')).toBeOnTheScreen();
  expect(screen.getByText('200 kcal from protein')).toBeOnTheScreen();
  await press('Targets');
  await fireEvent.changeText(screen.getByLabelText('Rest Energy (kcal)'), '900');
  await fireEvent.changeText(screen.getByLabelText('Weights Energy (kcal)'), '1200');
  await fireEvent.changeText(screen.getByLabelText('Cardio Energy (kcal)'), '1050');
  await press('Save targets');
  expect(await screen.findByText('Goal met')).toBeOnTheScreen();
  expect(mockTargets?.weights[0]).toBe(1200);
  expect(mockTargets?.cardio[0]).toBe(1050);
  await press('Next day');
  expect(screen.getByRole('button', { name: '2027-01-01' })).toBeOnTheScreen();
  await press('2027-01-01');
  await press('Today');
  expect(await screen.findByText('No food logged')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Next day' })).toBeDisabled();
});

test('shows a lifting plan alongside one manual target and moves the plan through Habits', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 30, 12) });
  await renderRouter('./src/app');
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await press('Lifting, 0 of 3 sessions');
  await press('Plan lifting, 2026-12-30');
  await press('Nutrition');
  expect(await screen.findByText('Lifting planned in Habits')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Rest' })).toBeChecked();
  expect(screen.queryByText('of 2,300 kcal')).toBeNull();
  await press('Habits');
  await press('Move lifting, 2026-12-30');
  await fireEvent.changeText(screen.getByLabelText('New lifting date'), '2026-12-31');
  await press('Save move');
  await press('Move lifting, 2026-12-31');
  await press('Cancel move');
  await press('Nutrition');
  expect(await screen.findByText('Daily energy')).toBeOnTheScreen();
  expect(screen.queryByText('Lifting planned in Habits')).toBeNull();
  await press('Today');
  await chooseDayParts(press, { Year: '2026', Month: 'December', Day: '31' });
  await press('View day');
  expect(await screen.findByText('Lifting planned in Habits')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Rest' })).toBeChecked();
  expect(screen.getByRole('radio', { name: 'Weights' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Add food' })).toBeDisabled();
});

test('keeps a manual Nutrition choice through Habits lifting save, retry and undo', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 30, 12) });
  jest.mocked(localCheckIns.save).mockRejectedValueOnce(new Error('Offline write failed'));
  mockMealRows.set('lunch', { id: 'lunch', dateKey: '2026-12-30', name: 'Lunch', nutrients: [900, 50, 85, 34] });
  await renderRouter('./src/app');
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await press('Mark done, lifting, today');
  expect(await screen.findByRole('button', { name: 'Retry save' })).toBeOnTheScreen();
  await press('Nutrition');
  expect(await screen.findByText('Daily energy')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Rest' })).toBeChecked();
  expect(screen.queryByText('Lifting logged in Habits')).toBeNull();
  jest.mocked(localCheckIns.save).mockClear();
  jest.mocked(localNutrition.log).mockClear();
  await user.press(screen.getByRole('radio', { name: 'Cardio' }));
  expect(await screen.findByText('of 130 g')).toBeOnTheScreen();
  expect(localCheckIns.save).not.toHaveBeenCalled();
  expect(localNutrition.log).not.toHaveBeenCalled();
  await press('Habits');
  await press('Retry save');
  expect(await screen.findByRole('button', { name: 'Lifting, 1 of 3 sessions' })).toBeOnTheScreen();
  await press('Nutrition');
  expect(await screen.findByText('Lifting logged in Habits')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Cardio' })).toBeChecked();
  expect(screen.getByText('of 130 g')).toBeOnTheScreen();
  expect(screen.getByText('900 kcal')).toBeOnTheScreen();
  await press('Habits');
  await press('Undo, lifting, today');
  expect(await screen.findByRole('button', { name: 'Lifting, 0 of 3 sessions' })).toBeOnTheScreen();
  await press('Nutrition');
  expect(await screen.findByText('of 130 g')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Cardio' })).toBeChecked();
  expect(screen.queryByText('Lifting logged in Habits')).toBeNull();
  expect(screen.getByText('900 kcal')).toBeOnTheScreen();
  expect(mockSavedCheckIns.size).toBe(0);
});

test('starts manual Nutrition modes at app launch without local presets', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 30, 23, 58) });
  mockSavedCheckIns = new Map([['2026-12-29', new Set(['lifting'])]]);
  const prepare = jest.mocked(localNutrition.prepareTargets);
  prepare.mockClear();
  await renderRouter('./src/app');
  const preparedAtLaunch = prepare.mock.calls.length;
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));

  await press('Mark done, lifting, today');
  expect(mockSavedCheckIns.get('2026-12-30')).toContain('lifting');
  expect(screen).toHavePathname('/');
  await act(() => { jest.advanceTimersByTime(180_000); });
  await press('Nutrition');
  expect(await screen.findByText('Daily energy')).toBeOnTheScreen();
  await press('Previous day');
  expect(await screen.findByText('Lifting logged in Habits')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Rest' })).toBeChecked();
  expect(screen.getByText('of 120 g')).toBeOnTheScreen();
  await press('Previous day');
  expect(await screen.findByText('of 140 g')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Weights' })).toBeChecked();
  expect(preparedAtLaunch).toBe(1);
});

test('keeps other Habits available while Nutrition migration fails and preserves a past lift on retry', async () => {
  const today = new Date(2026, 11, 30, 12);
  const pastDay = new Date(2026, 11, 29, 12);
  const shortDate = (date: Date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  jest.useFakeTimers({ now: today });
  mockSavedCheckIns = new Map([['2026-12-29', new Set(['lifting'])]]);
  const prepare = jest.mocked(localNutrition.prepareTargets);
  prepare.mockRejectedValueOnce(new Error('Could not open Nutrition'));
  await renderRouter('./src/app');
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));

  await user.press(screen.getByRole('checkbox', { name: `Stretch, ${shortDate(today)}, Open` }));
  expect(screen.getByRole('checkbox', { name: `Stretch, ${shortDate(today)}, Done` })).toBeChecked();
  await press('Lifting, 1 of 3 sessions');
  prepare.mockRejectedValueOnce(new Error('Could not open Nutrition'));
  await press(`Undo, lifting, ${shortDate(pastDay)}`);
  expect(mockSavedCheckIns.get('2026-12-29')).toContain('lifting');
  await press('Retry save');
  expect(await screen.findByRole('button', { name: 'Lifting, 0 of 3 sessions' })).toBeOnTheScreen();
  await press('Nutrition');
  await press('Previous day');
  expect(await screen.findByText('of 140 g')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Weights' })).toBeChecked();
  expect(screen.queryByText('Lifting logged in Habits')).toBeNull();
});

test('reconciles the dated mode when its saved write is not confirmed', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 31, 12) });
  jest.mocked(localNutrition.saveDayMode).mockImplementationOnce(async (dateKey, mode) => {
    mockDayModes.set(dateKey, mode);
    throw new Error('Connection failed after writing');
  });
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  await user.press(screen.getByRole('radio', { name: 'Weights' }));
  expect(await screen.findByText('of 140 g')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Weights' })).toBeChecked();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(mockDayModes.get('2026-12-31')).toBe('weights');
});

test('keeps the next day at Rest when a pending mode write loses acknowledgement across midnight', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 31, 23, 59) });
  let rejectWrite!: (error: Error) => void;
  const write = new Promise<void>((_, reject) => { rejectWrite = reject; });
  jest.mocked(localNutrition.saveDayMode).mockImplementationOnce(async (dateKey, mode) => {
    mockDayModes.set(dateKey, mode);
    await write;
  });
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await user.press(screen.getByRole('radio', { name: 'Weights' }));
  await act(() => { jest.advanceTimersByTime(120_000); });
  await press('Habits');
  await act(() => { rejectWrite(new Error('Connection failed after writing')); });
  await press('Nutrition');
  expect(await screen.findByText('of 120 g')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Rest' })).toBeChecked();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(mockDayModes.has('2027-01-01')).toBe(false);
  await press('Previous day');
  expect(await screen.findByText('of 140 g')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Weights' })).toBeChecked();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('hides the Nutrition target when an unconfirmed mode cannot be read until retry', async () => {
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  jest.mocked(localNutrition.saveDayMode).mockImplementationOnce(async (dateKey, mode) => {
    mockDayModes.set(dateKey, mode);
    throw new Error('Connection failed after writing');
  });
  jest.mocked(localNutrition.readPlanning).mockRejectedValueOnce(new Error('Offline read failed'));
  await user.press(screen.getByRole('radio', { name: 'Weights' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load Nutrition.');
  expect(screen.getByRole('radio', { name: 'Weights' })).toBeDisabled();
  expect(screen.getByRole('radio', { name: 'Rest' })).not.toBeChecked();
  expect(screen.queryByText('Daily energy')).toBeNull();

  await user.press(screen.getByRole('button', { name: 'Retry loading Nutrition' }));
  expect(await screen.findByText('of 140 g')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Weights' })).toBeChecked();
  expect(screen.queryByRole('alert')).toBeNull();
});

test.each(appThemes)('saves each mode per date and starts the new local day at Rest in $name', async ({ scheme }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  jest.useFakeTimers({ now: new Date(2026, 11, 31, 23, 59) });
  const write = jest.mocked(localNutrition.saveDayMode);
  write.mockRejectedValueOnce(new Error('Offline write interrupted')).mockRejectedValueOnce(new Error('Offline write interrupted'));
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const mode = (name: string) => screen.getByRole('radio', { name });
  const choose = (name: string) => user.press(mode(name));
  const press = (name: string) => user.press(screen.getByRole('button', { name }));

  expect(mode('Rest')).toBeChecked();
  await choose('Rest');
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save nutrition mode. Try again.');
  expect(mode('Rest')).toBeChecked();
  expect(mockDayModes.size).toBe(0);
  await choose('Weights');
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save nutrition mode. Try again.');
  expect(mode('Rest')).toBeChecked();
  expect(mockDayModes.size).toBe(0);
  await choose('Weights');
  expect(await screen.findByText('of 140 g')).toBeOnTheScreen();
  expect(mode('Weights')).toBeChecked();
  expect(screen.queryByText('of 120 g')).toBeNull();
  await choose('Cardio');
  expect(await screen.findByText('of 130 g')).toBeOnTheScreen();
  await choose('Rest');
  expect(await screen.findByText('of 120 g')).toBeOnTheScreen();
  expect(mockDayModes.get('2026-12-31')).toBe('rest');
  await choose('Weights');
  expect(await screen.findByText('of 140 g')).toBeOnTheScreen();

  await act(() => { jest.advanceTimersByTime(120_000); });
  expect(await screen.findByText('of 120 g')).toBeOnTheScreen();
  expect(mode('Rest')).toBeChecked();
  expect(mockDayModes.has('2027-01-01')).toBe(false);
  await press('Previous day');
  expect(await screen.findByText('of 140 g')).toBeOnTheScreen();
  expect(mode('Weights')).toBeChecked();
  await press('Next day');
  expect(await screen.findByText('of 120 g')).toBeOnTheScreen();
});

test('loads local presets into a reviewable Targets draft and retains saved edits when reopened', async () => {
  mockTargets = { rest: [1900, 115, 220, 60], weights: [2200, 145, 250, 70], cardio: [2100, 130, 240, 65] };
  mockLocalPresets = { rest: [1800, 110, 210, 60], weights: [2100, 120, 250, 70], cardio: [2000, 115, 240, 65] };
  const source = mockTargets;
  const write = jest.mocked(localNutrition.saveTargets);
  write.mockClear();
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));

  await press('Targets');
  expect(screen.getByLabelText('Rest Energy (kcal)')).toHaveDisplayValue('1900');
  await press('Apply local presets');
  expect(screen.getByText('Review the local presets below, then save your targets.')).toBeOnTheScreen();
  expect(screen.getByLabelText('Rest Energy (kcal)')).toHaveDisplayValue('1800');
  expect(screen.getByLabelText('Weights Energy (kcal)')).toHaveDisplayValue('2100');
  expect(screen.getByLabelText('Cardio Energy (kcal)')).toHaveDisplayValue('2000');
  expect(write).not.toHaveBeenCalled();
  await press('Cancel');
  expect(mockTargets).toBe(source);

  await press('Targets');
  await press('Apply local presets');
  await fireEvent.changeText(screen.getByLabelText('Weights Energy (kcal)'), '2175');
  await press('Save targets');
  expect(await screen.findByText('of 1,800 kcal')).toBeOnTheScreen();
  expect(write).toHaveBeenCalledWith({ ...mockLocalPresets, weights: [2175, 120, 250, 70] });
  await press('Targets');
  expect(screen.getByLabelText('Weights Energy (kcal)')).toHaveDisplayValue('2175');
});

test.each(appThemes)('searches and reviews Thai foods before saving an editable sourced meal in $name', async ({ scheme }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  jest.useFakeTimers({ now: new Date(2026, 11, 31, 12) });
  const log = jest.mocked(localNutrition.log);
  const updateLog = jest.mocked(localNutrition.updateLog);
  log.mockClear();
  updateLog.mockClear();
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = async (name: string | RegExp) => user.press(await screen.findByRole('button', { name }));
  const change = (name: string, value: string) => fireEvent.changeText(screen.getByLabelText(name), value);

  await press('Previous day');
  await press('Add food');
  await change('Search foods', 'ข้าวเหนียวมะม่วง');
  expect(screen.getByText('No matching Thai foods.')).toBeOnTheScreen();
  await change('Search foods', 'ผัดไทยไก่');
  expect(screen.queryByRole('button', { name: /Pad Thai with seafood/ })).toBeNull();
  await press(/Pad Thai with chicken/);
  expect(screen.getByRole('link', { name: 'View USDA FoodData Central source' })).toBeOnTheScreen();
  await press('Review totals');
  expect(screen.getByRole('alert')).toHaveTextContent(/greater than zero/);
  await press('Use 1 cup (200 g)');
  expect(screen.getByLabelText('Portion (g)')).toHaveDisplayValue('200');
  await press('Review totals');
  expect(screen.getByLabelText('Energy (kcal)')).toHaveDisplayValue('308');
  expect(screen.getByLabelText('Protein (g)')).toHaveDisplayValue('16.26');
  expect(log).not.toHaveBeenCalled();
  await press('Cancel');
  expect(await screen.findByText('No food logged')).toBeOnTheScreen();
  expect(log).not.toHaveBeenCalled();

  await press('Add food');
  await change('Search foods', 'Chicken Pad Thai');
  await press(/Pad Thai with chicken/);
  await change('Portion (g)', '50');
  await press('Review totals');
  expect(screen.getByLabelText('Energy (kcal)')).toHaveDisplayValue('77');
  expect(screen.getByText('USDA estimate · 50 g source portion')).toBeOnTheScreen();
  await change('Energy (kcal)', '85');
  expect(screen.getByText('Edited USDA estimate · 50 g source portion')).toBeOnTheScreen();
  await user.press(screen.getByRole('checkbox', { name: /Save as favorite/ }));
  await press('Log meal');
  const source = { dataset: 'usda-fndds-2021-2023', fdcId: 2708806, grams: 50, edited: true };
  const saved = { name: 'Pad Thai with chicken', nutrients: [85, 4.065, 7.2, 3.75], source };
  expect(log).toHaveBeenLastCalledWith(expect.any(String), '2026-12-30', saved, true);
  await press('Meal details, Pad Thai with chicken');
  expect(screen.getByText('Edited USDA estimate · 50 g source portion')).toBeOnTheScreen();
  expect(screen.getByRole('link', { name: 'View USDA FoodData Central source' })).toBeOnTheScreen();
  await press('Edit meal');
  await change('Protein (g)', '7');
  await press('Save correction');
  expect(updateLog).toHaveBeenLastCalledWith(expect.any(String), '2026-12-30', expect.objectContaining({ ...saved, nutrients: [85, 7, 7.2, 3.75] }), expect.objectContaining(saved));
  await press('Next day');
  await press('Add food');
  await press('Add Pad Thai with chicken');
  expect(log).toHaveBeenLastCalledWith(expect.any(String), '2026-12-31', saved, false);
});

test.each(appThemes)('reviews the maintenance estimate and saves only manually reviewed Nutrition targets in $name', async ({ scheme }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  const write = jest.mocked(localNutrition.saveTargets);
  write.mockClear();
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  const change = (name: string, value: string) => fireEvent.changeText(screen.getByLabelText(name), value);

  await press('Targets');
  await change('Rest Energy (kcal)', '2060');
  await press('Estimate maintenance');
  await press('Calculate estimate');
  expect(await screen.findByRole('alert')).toHaveTextContent('Enter a whole age from 19 to 120 years.');
  expect(screen.queryByRole('button', { name: 'Apply to targets' })).toBeNull();
  await change('Age (years)', '37');
  await press('Cancel');
  expect(screen.getByLabelText('Rest Energy (kcal)')).toHaveDisplayValue('2060');
  expect(write).not.toHaveBeenCalled();

  await press('Estimate maintenance');
  expect(screen.getByLabelText('Age (years)')).toHaveDisplayValue('');
  await change('Age (years)', '37');
  await change('Height (cm)', '172');
  await change('Weight (kg)', '74');
  await user.press(screen.getByRole('radio', { name: 'Female' }));
  await user.press(screen.getByRole('radio', { name: 'Active' }));
  await change('Weights days', '3');
  await change('Run / incline walk days', '2');
  await press('Calculate estimate');
  expect(await screen.findByText('About 2,489 kcal/day on average')).toBeOnTheScreen();
  expect(screen.getByText('Rest · 2 days')).toBeOnTheScreen();
  expect(write).not.toHaveBeenCalled();
  await change('Run / incline walk days', '5');
  expect(screen.queryByRole('button', { name: 'Apply to targets' })).toBeNull();
  await press('Calculate estimate');
  expect(await screen.findByRole('alert')).toHaveTextContent(/totaling 0 to 7/);
  await change('Run / incline walk days', '2');
  await press('Calculate estimate');
  await press('Apply to targets');
  expect(screen.getByText('Review and edit the estimated targets below before saving.')).toBeOnTheScreen();
  expect(screen.getByLabelText('Rest Energy (kcal)')).toHaveDisplayValue('2360');
  expect(screen.getByLabelText('Weights Energy (kcal)')).toHaveDisplayValue('2600');
  expect(screen.getByLabelText('Cardio Energy (kcal)')).toHaveDisplayValue('2450');
  expect(write).not.toHaveBeenCalled();
  await change('Cardio Protein (g)', '125');
  await press('Save targets');
  expect(await screen.findByText('of 2,360 kcal')).toBeOnTheScreen();
  expect(write).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenLastCalledWith({ rest: [2360, 118, 295, 78.7], weights: [2600, 130, 325, 86.7], cardio: [2450, 125, 306.3, 81.7] });
});

test('cannot move a lifting plan after its source was marked completed while the move form was open', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 30, 12) });
  mockLiftingPlans.set('existing', '2026-12-30');
  await renderRouter('./src/app');
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await press('Lifting, 0 of 3 sessions');
  await press('Move lifting, 2026-12-30');
  await press('Mark done, lifting, today');
  expect(await screen.findByRole('button', { name: 'Lifting, 1 of 3 sessions' })).toBeOnTheScreen();
  await fireEvent.changeText(screen.getByLabelText('New lifting date'), '2026-12-31');
  await press('Save move');
  expect(await screen.findByRole('alert')).toHaveTextContent('Only current or future uncompleted lifting plans can be moved.');
  expect(mockLiftingPlans.get('existing')).toBe('2026-12-30');
  await press('Cancel move');
  await press('Undo, lifting, today');
  expect(await screen.findByRole('button', { name: 'Move lifting, 2026-12-30' })).toBeOnTheScreen();
});

test('shows daily totals after a failed Nutrition read succeeds on refocus', async () => {
  jest.mocked(localNutrition.listMeals).mockRejectedValueOnce(new Error('Read failed'));
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load Nutrition.');
  expect(screen.getByRole('button', { name: 'Targets' })).toBeDisabled();
  await user.press(screen.getByRole('button', { name: 'Habits' }));
  await user.press(screen.getByRole('button', { name: 'Nutrition' }));
  expect(await screen.findByText('Daily energy')).toBeOnTheScreen();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('button', { name: 'Targets' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Add food' })).toBeEnabled();
});

test('finds a favorite, corrects a past meal and confirms removal without changing the favorite', async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 2, 12) });
  const meal: MealEntry = { id: 'saved', name: 'Krapao', nutrients: [670, 38, 80, 22] };
  mockMealFavorites.set(meal.id, meal);
  mockMealFavorites.set('other', { id: 'other', name: 'Omelette', nutrients: [350, 15, 20, 22] });
  mockMealRows.set(meal.id, { ...meal, dateKey: '2026-12-31' });
  mockMealRows.set('today', { ...meal, id: 'today', dateKey: '2027-01-02' });
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await press('Today');
  await chooseDayParts(press, { Year: '2026', Month: 'December', Day: '31' });
  await press('View day');
  await press('Meal details, Krapao');
  await press('Edit meal');
  await fireEvent.changeText(screen.getByLabelText('Servings of current entry'), '0');
  await press('Save correction');
  expect(screen.getByRole('alert')).toHaveTextContent('Enter servings greater than zero.');
  await fireEvent.changeText(screen.getByLabelText('Servings of current entry'), '0.5');
  await fireEvent.changeText(screen.getByLabelText('Energy (kcal)'), '660');
  expect(screen.getByText('330 kcal')).toBeOnTheScreen();
  await press('Save correction');
  expect(await screen.findByText('330 kcal')).toBeOnTheScreen();
  expect(mockMealRows.get('saved')?.nutrients).toEqual([330, 19, 40, 11]);
  expect(screen.getByText('1,670 left')).toBeOnTheScreen();
  await press('Meal details, Krapao');
  await press('Remove entry');
  await press('Cancel');
  expect(screen.getByRole('header', { name: 'Meal details' })).toBeOnTheScreen();
  await press('Remove entry');
  await press('Confirm remove');
  expect(await screen.findByText('No food logged')).toBeOnTheScreen();
  await press('Add food');
  await fireEvent.changeText(screen.getByLabelText('Search foods'), 'krap');
  expect(screen.queryByRole('button', { name: 'Add Omelette' })).toBeNull();
  await press('Add Krapao');
  expect(await screen.findByRole('button', { name: 'Meal details, Krapao' })).toBeOnTheScreen();
  expect(screen.getByText('Daily total · 670 kcal')).toBeOnTheScreen();
  expect(mockMealRows.get('today')?.nutrients).toEqual(meal.nutrients);
  expect(mockMealFavorites.get('saved')).toEqual(meal);
});

async function renderMoneyTestApp(width = 390, fontScale = 1) {
  const dimensions = { width, height: 844, scale: 2, fontScale };
  jest.spyOn(ReactNative.Dimensions, 'get').mockReturnValue(dimensions);
  await renderRouter('./src/app');
}

test.each(appThemes)('opens the current month directly without a range selector in $name', async ({ scheme }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  await renderMoneyTestApp(320, 1.4);
  const user = userEvent.setup();
  const button = (name: string) => screen.getByRole('button', { name });
  await user.press(button('Money'));
  expect(screen.queryByRole('button', { name: 'Week' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Month' })).toBeNull();
  await user.press(button('Overview'));
  expect(screen.queryByRole('button', { name: 'Week' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Choose date' })).toBeNull();
  expect(await screen.findByLabelText('Expenses ฿0.00')).toBeOnTheScreen();
  await user.press(button('Choose month'));
  await user.press(button('This month'));
  expect(screen.getByRole('header', { name: 'Overview' })).toBeOnTheScreen();
});

test.each(appThemes)('highlights the selected transaction type in $name', async ({ scheme, palette }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  await renderMoneyTestApp();
  const user = userEvent.setup();
  const button = (name: string) => screen.getByRole('button', { name });
  await user.press(button('Money'));
  await user.press(await screen.findByRole('button', { name: 'Add transaction' }));
  for (const [index, name] of ['Expense', 'Income', 'Expense'].entries()) {
    if (index > 0) await user.press(button(name));
    expect(button(name)).toBeSelected();
    expect(button(name)).toHaveStyle({ backgroundColor: palette.text });
    expect(within(button(name)).getByText(name)).toHaveStyle({ color: palette.background });
    expect(button(name === 'Expense' ? 'Income' : 'Expense')).not.toBeSelected();
  }
});

test.each(appThemes)('saves a categorized Money expense and rejects extra decimal places in $name', async ({ scheme, palette }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  await renderMoneyTestApp();
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  await press('Money');
  expect(screen).toHavePathname('/money');
  expect(screen.getByRole('header', { name: 'Money' })).toHaveStyle({ color: palette.text });
  await press('Add transaction');
  await fireEvent.changeText(screen.getByLabelText('Amount (THB)'), '87.055');
  await fireEvent.changeText(screen.getByLabelText('Category'), 'Food');
  await press('Save expense');
  expect(screen.getByRole('alert')).toHaveTextContent('Enter a positive THB amount with at most two decimal places.');
  expect(mockMoneyEntries.size).toBe(0);
  await fireEvent.changeText(screen.getByLabelText('Amount (THB)'), '87.05');
  await press('Save expense');
  expect(await screen.findByText('Net −฿87.05')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: /^Edit expense, Food, ฿87\.05/ })).toBeOnTheScreen();
  expect(mockMoneyEntries.get('transaction-1')).toMatchObject({ kind: 'expense', satang: 8705 });
});

test('retries the same Money entry after a committed add loses its acknowledgement', async () => {
  const add = jest.mocked(localMoney.add);
  add.mockClear();
  add.mockImplementationOnce(async (entry) => {
    mockMoneyEntries.set(entry.id, entry);
    throw new Error('Lost write acknowledgement');
  });
  await renderMoneyTestApp();
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  await press('Money');
  await press('Add transaction');
  await fireEvent.changeText(screen.getByLabelText('Amount (THB)'), '87.05');
  await fireEvent.changeText(screen.getByLabelText('Category'), 'Food');
  await press('Save expense');
  expect(screen.getByRole('alert')).toHaveTextContent('Could not confirm this expense was saved. Retry save or cancel to review your transactions.');
  expect(screen.getByLabelText('Amount (THB)')).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('Amount (THB)'), '95');
  expect(screen.getByDisplayValue('87.05')).toBeOnTheScreen();
  expect(screen.queryByDisplayValue('95')).toBeNull();
  await press('Retry save');

  expect(await within(screen.getByLabelText('Period totals')).findByText('฿87.05')).toBeOnTheScreen();

  expect(screen.getAllByRole('button', { name: /Edit expense, Food, ฿87\.05/ })).toHaveLength(1);
  expect(add).toHaveBeenCalledTimes(2);
  expect(add.mock.calls[1]).toEqual(add.mock.calls[0]);
  expect(mockMoneyEntries.size).toBe(1);
});

test('refreshes Money transactions when canceling after an unconfirmed add', async () => {
  jest.mocked(localMoney.add).mockImplementationOnce(async (entry) => {
    mockMoneyEntries.set(entry.id, entry);
    throw new Error('Lost write acknowledgement');
  });
  await renderMoneyTestApp();
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  await press('Money');
  expect(await screen.findByText('No transactions')).toBeOnTheScreen();
  await press('Add transaction');
  await press('Income');
  await fireEvent.changeText(screen.getByLabelText('Amount (THB)'), '100.75');
  await fireEvent.changeText(screen.getByLabelText('Category'), 'Salary');
  await press('Save income');
  expect(screen.getByRole('alert')).toBeOnTheScreen();
  await press('Cancel');

  expect(await screen.findByText('Net ฿100.75')).toBeOnTheScreen();

  expect(screen.getAllByRole('button', { name: /Edit income, Salary, ฿100\.75/ })).toHaveLength(1);
  expect(mockMoneyEntries.size).toBe(1);
});

test('keeps the Money draft editable when allocating an ID fails before writing', async () => {
  jest.mocked(localMoney.newId).mockRejectedValueOnce(new Error('Could not open storage'));
  await renderMoneyTestApp();
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  await press('Money');
  await press('Add transaction');
  await fireEvent.changeText(screen.getByLabelText('Amount (THB)'), '87.05');
  await fireEvent.changeText(screen.getByLabelText('Category'), 'Food');
  await press('Save expense');
  expect(screen.getByRole('alert')).toHaveTextContent('Could not save expense. Try again.');
  expect(screen.getByLabelText('Amount (THB)')).toBeEnabled();
  expect(mockMoneyEntries.size).toBe(0);
  await fireEvent.changeText(screen.getByLabelText('Amount (THB)'), '95');
  await press('Save expense');
  expect(await within(screen.getByLabelText('Period totals')).findByText('฿95.00')).toBeOnTheScreen();
  expect(mockMoneyEntries.size).toBe(1);
});

test('shows monthly Money spending and the largest category across year boundaries', async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 4, 12) });
  mockMoneyEntries.set('sunday', { id: 'sunday', dateKey: '2027-01-03', category: 'Food', satang: 8705, kind: 'expense' });
  mockMoneyEntries.set('monday', { id: 'monday', dateKey: '2027-01-04', category: 'Travel', satang: 2000, kind: 'expense' });
  mockMoneyEntries.set('monday-2', { id: 'monday-2', dateKey: '2027-01-04', category: 'Food', satang: 1050, kind: 'expense' });
  mockMoneyEntries.set('december', { id: 'december', dateKey: '2026-12-30', category: 'Food', satang: 500, kind: 'expense' });
  await renderMoneyTestApp();
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  await press('Money');
  await press('Overview');
  expect(await screen.findByLabelText('Expenses ฿117.55')).toBeOnTheScreen();
  expect(within(screen.getByLabelText('Spending by category')).getAllByRole('button')[0]).toBe(screen.getByRole('button', { name: 'Food, ฿97.55' }));
  await press('Back');
  expect(await within(screen.getByLabelText('Period totals')).findByText('฿117.55')).toBeOnTheScreen();
  await press('Later');
  expect(screen.getByText('February 2027')).toBeOnTheScreen();
  expect(await screen.findByText('No transactions')).toBeOnTheScreen();
  await press('Choose month');
  expect(screen.queryByRole('button', { name: 'Date' })).toBeNull();
  expect(screen.getByRole('button', { name: 'February 2027', selected: true })).toBeOnTheScreen();
  await press('Previous year');
  await press('Cancel');
  expect(screen.getByText('February 2027')).toBeOnTheScreen();
  await press('Choose month');
  await press('Previous year');
  await press('December 2026');
  expect(await within(screen.getByLabelText('Period totals')).findByText('฿5.00')).toBeOnTheScreen();
  await press('Overview');
  expect(screen.getByText('January 2027')).toBeOnTheScreen();
  expect(await within(screen.getByLabelText('Period totals')).findByText('฿117.55')).toBeOnTheScreen();
  await press('Choose month');
  await press('Previous year');
  await press('December 2026');
  expect(screen.getByText('December 2026')).toBeOnTheScreen();
  expect(await within(screen.getByLabelText('Period totals')).findByText('฿5.00')).toBeOnTheScreen();
});

test.each(appThemes)('reconciles the Money monthly budget through edits and month changes in $name', async ({ scheme, palette }) => {
  jest.useFakeTimers({ now: new Date(2027, 0, 4, 12) });
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  mockMoneyEntries.set('other-week', { id: 'other-week', dateKey: '2027-01-23', category: 'Food', satang: 3000, kind: 'expense' });
  mockMoneyEntries.set('income', { id: 'income', dateKey: '2027-01-04', category: 'Salary', satang: 50000, kind: 'income' });
  await renderMoneyTestApp();
  const user = userEvent.setup();
  const press = (name: string | RegExp) => user.press(screen.getByRole('button', { name }));
  const change = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);
  await press('Money');
  await press('Overview');
  expect(await within(screen.getByLabelText('Period totals')).findByText('฿30.00')).toBeOnTheScreen();
  expect(await screen.findByText('Monthly budget · 2027-01')).toHaveStyle({ color: palette.text });
  await press('Set monthly limit');
  await change('Monthly limit (THB)', '0');
  await press('Save monthly limit');
  expect(screen.getByRole('alert')).toHaveTextContent(/positive THB amount/);
  await change('Monthly limit (THB)', '100.05');
  await press('Save monthly limit');
  expect(await screen.findByText('฿30 of ฿100.05 spent')).toBeOnTheScreen();
  expect(screen.getByText('฿70.05 remaining')).toBeOnTheScreen();

  await press('Back');
  await press('Add transaction');
  await change('Category', 'Travel');
  await change('Amount (THB)', '75');
  await press('Save expense');
  await press('Overview');
  expect(await screen.findByText('฿4.95 over limit')).toBeOnTheScreen();
  await press('Transactions');
  await press(/^Edit expense, Travel/);
  await change('Amount (THB)', '60');
  await press('Save correction');
  await press('Done');
  await press('Back');
  expect(await screen.findByText('฿10.05 remaining')).toBeOnTheScreen();
  await press('Transactions');
  await press(/^Edit expense, Travel/);
  await press('Date');
  await chooseDayParts(press, { Month: 'February', Day: '1' });
  await press('Use date');
  await press('Save correction');
  await press('Done');
  await press('Back');
  expect(await screen.findByText('Monthly budget · 2027-02')).toBeOnTheScreen();
  expect(await screen.findByText('No monthly limit set')).toBeOnTheScreen();

  await press('Set monthly limit');
  await change('Monthly limit (THB)', '50');
  await press('Save monthly limit');
  expect(await screen.findByText('฿10 over limit')).toBeOnTheScreen();
  await press('Transactions');
  await press(/^Edit expense, Travel/);
  await press('Remove expense');
  await press('Remove expense');
  await press('Back');
  expect(await screen.findByText('฿0 of ฿50 spent')).toBeOnTheScreen();
  await press('Edit monthly limit');
  expect(screen.getByLabelText('Monthly limit (THB)')).toHaveDisplayValue('50.00');
  await change('Monthly limit (THB)', '65.25');
  await press('Save monthly limit');
  expect(await screen.findByText('฿65.25 remaining')).toBeOnTheScreen();
  await press('Edit monthly limit');
  await press('Clear monthly limit');
  expect(await screen.findByText('No monthly limit set')).toBeOnTheScreen();

  await press('Choose month');
  await press('January 2027');
  expect(await screen.findByText('฿70.05 remaining')).toBeOnTheScreen();
  expect(within(screen.getByLabelText('Period totals')).getByText('฿30.00')).toBeOnTheScreen();
  expect(mockMonthlyLimits).toEqual(new Map([['2027-01', 10005]]));
});

test('keeps Money transactions available after a budget read failure and refreshes an unconfirmed limit on Cancel', async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 4, 12) });
  jest.mocked(localMoney.readMonthlyBudget).mockRejectedValueOnce(new Error('Budget read failed'));
  jest.mocked(localMoney.setMonthlyLimit).mockImplementationOnce(async (month, satang) => {
    if (satang !== null) mockMonthlyLimits.set(month, satang);
    throw new Error('Budget write acknowledgement lost');
  });
  await renderMoneyTestApp();
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  await press('Money');
  expect(await screen.findByText('No transactions')).toBeOnTheScreen();
  await press('Overview');
  await user.press(await screen.findByRole('button', { name: 'Retry loading monthly budget' }));
  await user.press(await screen.findByRole('button', { name: 'Set monthly limit' }));
  await fireEvent.changeText(screen.getByLabelText('Monthly limit (THB)'), '50');
  await press('Save monthly limit');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not confirm the monthly limit was saved/);
  await press('Cancel');
  expect(await screen.findByText('฿50 remaining')).toBeOnTheScreen();
});

function moneyPhotoFixture(uri: string, byte: number): ImagePickerAsset {
  return {
    uri, width: 600, height: 800,
    file: { arrayBuffer: async () => Uint8Array.of(byte).buffer } as ImagePickerAsset['file'],
  };
}

function mockMoneyPhotoDigest() {
  jest.mocked(digest).mockImplementation(async (_algorithm, data) => {
    const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
    return new Uint8Array(32).fill(bytes[0]).buffer;
  });
}

test.each(appThemes)('reviews a multi-date Money batch, corrects unreadable fields, and skips duplicate photos in $name', async ({ scheme, palette }) => {
  jest.useFakeTimers({ now: new Date(2027, 0, 4, 12) });
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  const first = moneyPhotoFixture('file:///line-man.png', 1);
  const duplicate = moneyPhotoFixture('file:///line-man-copy.png', 1);
  const unreadable = moneyPhotoFixture('file:///unclear.png', 2);
  const pick = jest.mocked(launchImageLibraryAsync);
  pick.mockResolvedValueOnce({ canceled: false, assets: [first, duplicate, unreadable] });
  pick.mockResolvedValueOnce({ canceled: false, assets: [duplicate] });
  mockMoneyPhotoDigest();
  const read = jest.fn(async (uri: string) => uri === first.uri ? 'Note: LINE MAN\nPaid to: Cafe\nAmount: 87.00 THB' : 'Paid to: Example recipient');
  jest.mocked(createSlipReader).mockResolvedValueOnce(read);

  await renderMoneyTestApp();
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  const field = (name: string) => screen.getByLabelText(name);
  await press('Money');
  await press('Import slips');
  await press('Multiple photos');
  await press('Open Photos');
  expect(await screen.findByRole('header', { name: 'Review slip' })).toHaveStyle({ color: palette.text });
  expect(pick).toHaveBeenLastCalledWith(expect.objectContaining({ mediaTypes: ['images'], allowsMultipleSelection: true }));
  expect(read.mock.calls).toEqual([[first.uri], [unreadable.uri]]);
  expect(screen.getByText('1 duplicate photo skipped.')).toBeOnTheScreen();
  expect(field('Slip 1 Expense name')).toHaveDisplayValue('LINE MAN');
  expect(field('Slip 1 Amount (THB)')).toHaveDisplayValue('87.00');
  await press('Next slip');
  expect(screen.getByRole('alert')).toHaveTextContent(/Slip 1.*category/);
  expect(mockMoneyEntries.size).toBe(0);

  await press('Choose category');
  expect(screen.getByRole('button', { name: 'Use selected category' })).toBeDisabled();
  await press('Food');
  expect(screen.getByRole('button', { name: 'Food' })).toBeSelected();
  await press('Use selected category');
  await press('Next slip');
  expect(screen.getByRole('header', { name: 'Missing details' })).toBeOnTheScreen();
  expect(field('Slip 2 Expense name')).toHaveDisplayValue('Example recipient');
  await fireEvent.changeText(field('Slip 2 Expense name'), 'Manual entry');
  await fireEvent.changeText(field('Slip 2 Amount (THB)'), '13');
  await press('Slip 2 Date');
  await chooseDayParts(press, { Day: '5' });
  await press('Use date');
  await press('Choose category');
  await press('Travel');
  await press('Use selected category');
  await press('Review expenses');
  expect(screen.getByText('2 slips · ฿100.00')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Edit slip 2, Manual entry, ฿13.00, Travel, 5 Jan' })).toBeOnTheScreen();
  await press('Cancel import');
  expect(screen.getByRole('header', { name: 'Discard slip review?' })).toBeOnTheScreen();
  await press('Keep editing');
  expect(screen.getByText('2 slips · ฿100.00')).toBeOnTheScreen();
  expect(mockMoneyEntries.size).toBe(0);
  jest.mocked(localMoney.recordSlipExpenses).mockImplementationOnce(async (entries) => {
    entries.forEach((entry) => mockMoneyEntries.set(entry.id, entry));
    throw new Error('Lost write acknowledgement');
  });
  await press('Save 2 expenses');
  expect(screen.getByRole('alert')).toHaveTextContent(/Could not confirm the import/);
  await press('Retry import');
  expect(await screen.findByRole('header', { name: 'Expenses saved' })).toBeOnTheScreen();
  expect(screen.getByText('2 expenses recorded')).toBeOnTheScreen();
  expect(screen.getByText('1 duplicate photo skipped.')).toBeOnTheScreen();
  await press('View transactions');
  expect(await screen.findByRole('button', { name: 'Edit expense, Manual entry, Travel, ฿13, 2027-01-05' })).toBeOnTheScreen();
  await press('Edit expense, LINE MAN, Food, ฿87, 2027-01-04');
  expect(field('Expense name')).toHaveDisplayValue('LINE MAN');
  await fireEvent.changeText(field('Expense name'), 'Lunch delivery');
  await press('Save correction');
  await press('Done');
  expect(await screen.findByRole('button', { name: 'Edit expense, Lunch delivery, Food, ฿87, 2027-01-04' })).toBeOnTheScreen();

  await press('Back');
  await press('Import slips');
  await press('Open Photos');
  expect(pick).toHaveBeenLastCalledWith(expect.objectContaining({ allowsMultipleSelection: false }));
  expect(await screen.findByText('1 duplicate photo skipped.')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /^Save \d/ })).toBeNull();
  await press('Cancel import');
  expect(mockMoneyEntries.size).toBe(2);
});

test('protects reviewed Money slip fields from Cancel and Android Back until confirmed discard', async () => {
  jest.replaceProperty(ReactNative.Platform, 'OS', 'android');
  const back = jest.spyOn(ReactNative.BackHandler, 'addEventListener');
  const record = jest.mocked(localMoney.recordSlipExpenses).mockClear();
  mockMoneyPhotoDigest();
  jest.mocked(launchImageLibraryAsync).mockResolvedValueOnce({ canceled: false, assets: [moneyPhotoFixture('file:///review.png', 31)] });
  jest.mocked(createSlipReader).mockResolvedValueOnce(jest.fn(async () => 'Paid to: Example vendor\nAmount: 41.50 THB'));
  await renderMoneyTestApp();
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  const hardwareBack = () => act(() => {
    expect(back.mock.lastCall?.[1]({ type: 'hardwareBackPress', timeStamp: 0 })).toBe(true);
  });
  await press('Money');
  await press('Import slips');
  await press('Open Photos');
  await fireEvent.changeText(await screen.findByLabelText('Slip 1 Expense name'), 'Edited vendor');
  await press('Choose category');
  await press('Enter custom category');
  await fireEvent.changeText(screen.getByLabelText('Custom category'), 'Stationery');
  await press('Cancel import');
  expect(screen.getByRole('header', { name: 'Discard slip review?' })).toBeOnTheScreen();
  await hardwareBack();
  expect(screen.getByLabelText('Custom category')).toHaveDisplayValue('Stationery');
  await press('Use selected category');
  await hardwareBack();
  expect(screen.getByRole('header', { name: 'Discard slip review?' })).toBeOnTheScreen();
  await press('Keep editing');
  expect(screen.getByLabelText('Slip 1 Expense name')).toHaveDisplayValue('Edited vendor');
  expect(screen.getByRole('button', { name: 'Choose category, Stationery' })).toBeOnTheScreen();
  await press('Remove slip 1');
  expect(screen.getByRole('header', { name: 'Discard slip review?' })).toBeOnTheScreen();
  await press('Keep editing');
  await press('Cancel import');
  await press('Discard');
  expect(screen.getByRole('header', { name: 'Money' })).toBeOnTheScreen();
  expect(record).not.toHaveBeenCalled();
  expect(mockMoneyEntries.size).toBe(0);
});

test('locks Money slip cancellation during the write and opens stored transactions after an uncertain acknowledgement', async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 4, 12) });
  jest.replaceProperty(ReactNative.Platform, 'OS', 'android');
  const back = jest.spyOn(ReactNative.BackHandler, 'addEventListener');
  const record = jest.mocked(localMoney.recordSlipExpenses).mockClear();
  let finishWrite!: () => void;
  const acknowledged = new Promise<void>((resolve) => { finishWrite = resolve; });
  record.mockImplementationOnce(async (entries) => {
    entries.forEach(entry => mockMoneyEntries.set(entry.id, entry));
    await acknowledged;
    throw new Error('Lost write acknowledgement');
  });
  mockMoneyPhotoDigest();
  jest.mocked(launchImageLibraryAsync).mockResolvedValueOnce({ canceled: false, assets: [moneyPhotoFixture('file:///save.png', 32)] });
  jest.mocked(createSlipReader).mockResolvedValueOnce(jest.fn(async () => 'Paid to: Example vendor\nAmount: 41.50 THB'));
  await renderMoneyTestApp();
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  const hardwareBack = () => act(() => {
    expect(back.mock.lastCall?.[1]({ type: 'hardwareBackPress', timeStamp: 0 })).toBe(true);
  });
  await press('Money');
  await press('Import slips');
  await press('Open Photos');
  await press('Choose category');
  await press('Shopping');
  await press('Use selected category');
  await press('Slip 1 Date');
  await chooseDayParts(press, { Month: 'February' });
  await press('Use date');
  await press('Save expense');
  expect(screen.getByRole('button', { name: 'Cancel import' })).toBeDisabled();
  await hardwareBack();
  expect(screen.getByRole('header', { name: 'Review slip' })).toBeOnTheScreen();
  await act(() => { finishWrite(); });
  await hardwareBack();
  expect(screen.getByRole('header', { name: 'Check imported transactions?' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
  await press('Keep editing');
  expect(screen.getByRole('button', { name: 'Retry import' })).toBeEnabled();
  expect(screen.getByLabelText('Slip 1 Expense name')).toBeDisabled();
  await press('Cancel import');
  await press('View transactions');
  expect(await screen.findByRole('button', { name: 'Edit expense, Example vendor, Shopping, ฿41.5, 2027-02-04' })).toBeOnTheScreen();
  expect(record).toHaveBeenCalledTimes(1);
  expect(mockMoneyEntries.size).toBe(1);
  await press('Back');
  expect(screen.getByText('January 2027')).toBeOnTheScreen();
});

test('records Money income on a selected date and updates net without adding spending', async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 4, 12) });
  await renderMoneyTestApp();
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  await press('Money');

  await press('Add transaction');
  await press('Income');
  expect(screen.getByRole('header', { name: 'New transaction' })).toBeOnTheScreen();
  await fireEvent.changeText(screen.getByLabelText('Amount (THB)'), '100.75');
  await fireEvent.changeText(screen.getByLabelText('Category'), 'Salary');
  await press('Date');
  await chooseDayParts(press, { Day: '12' });
  await press('Use date');
  await press('Save income');
  expect([...mockMoneyEntries.values()]).toEqual([expect.objectContaining({ dateKey: '2027-01-12', kind: 'income' })]);
  expect(await screen.findByText('Net ฿100.75')).toBeOnTheScreen();
  expect(within(screen.getByLabelText('Period totals')).getByText('฿0.00')).toBeOnTheScreen();


  expect(screen.getByText('+฿100.75')).toBeOnTheScreen();


  await press('Add transaction');
  await fireEvent.changeText(screen.getByLabelText('Amount (THB)'), '20.25');
  await fireEvent.changeText(screen.getByLabelText('Category'), 'Food');
  await press('Save expense');
  expect(await screen.findByText('Net ฿80.50')).toBeOnTheScreen();
  expect(within(screen.getByLabelText('Period totals')).getByText('Income ฿100.75')).toBeOnTheScreen();
  expect(within(screen.getByLabelText('Period totals')).getByText('฿20.25')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: /^Edit expense, Food, ฿20\.25/ })).toBeOnTheScreen();
  expect(mockMoneyEntries.size).toBe(2);
  expect(mockMoneyEntries.get('transaction-1')).toMatchObject({ kind: 'income', satang: 10075 });
});

test('reviews pasted slip text if the native reader is unavailable without saving automatically', async () => {
  mockMoneyPhotoDigest();
  const asset = moneyPhotoFixture('file:///paste.png', 12);
  jest.mocked(launchImageLibraryAsync).mockResolvedValueOnce({ canceled: false, assets: [asset] });
  jest.mocked(createSlipReader).mockResolvedValueOnce(async () => null);
  await renderMoneyTestApp();
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await press('Money');
  await press('Import slips');
  await press('Open Photos');
  const copiedText = 'จำนวน:\n389.30 บาท\nบันทึกช่วยจำ: อาหาร';
  await fireEvent.changeText(await screen.findByLabelText('Slip text'), copiedText);
  await press('Cancel import');
  await press('Keep editing');
  expect(screen.getByLabelText('Slip text')).toHaveDisplayValue(copiedText);
  await press('Use pasted text');
  expect(screen.getByLabelText('Slip 1 Expense name')).toHaveDisplayValue('อาหาร');
  expect(screen.getByLabelText('Slip 1 Amount (THB)')).toHaveDisplayValue('389.30');
  expect(mockMoneyEntries.size).toBe(0);
});

test('can skip stalled local Money slip recognition, review manually, and save a single photo', async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 4, 12) });
  mockMoneyPhotoDigest();
  const asset = moneyPhotoFixture('file:///manual-fixture.png', 4);
  jest.mocked(launchImageLibraryAsync).mockResolvedValueOnce({ canceled: false, assets: [asset] });
  const read = jest.fn((_uri: string) => new Promise<string>(() => {}));
  jest.mocked(createSlipReader).mockResolvedValueOnce(read);
  await renderMoneyTestApp();
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  await press('Money');
  await press('Import slips');
  await press('Open Photos');
  expect(await screen.findByRole('header', { name: 'Scanning slips' })).toBeOnTheScreen();
  expect(screen.getByText('0 of 1 scanned')).toBeOnTheScreen();
  expect(mockMoneyEntries.size).toBe(0);
  await press('Enter manually');
  expect(await screen.findByRole('header', { name: 'Missing details' })).toBeOnTheScreen();
  await fireEvent.changeText(screen.getByLabelText('Slip 1 Expense name'), 'Train ticket');
  await fireEvent.changeText(screen.getByLabelText('Slip 1 Amount (THB)'), '12.50');
  await press('Choose category');
  await press('Enter custom category');
  await fireEvent.changeText(screen.getByLabelText('Custom category'), 'Train');
  await press('Use selected category');
  await press('Slip 1 Date');
  await chooseDayParts(press, { Day: '5' });
  await fireEvent(screen.getByTestId('day-picker-sheet'), 'requestClose');
  expect(screen.getByRole('button', { name: 'Slip 1 Date' })).toHaveAccessibilityValue({ text: '4 Jan 2027' });
  expect(screen.getByLabelText('Slip 1 Expense name')).toHaveDisplayValue('Train ticket');
  expect(screen.getByLabelText('Slip 1 Amount (THB)')).toHaveDisplayValue('12.50');
  expect(screen.getByText('Train')).toBeOnTheScreen();
  await press('Slip 1 Date');
  await chooseDayParts(press, { Day: '6' });
  await press('Use date');
  await press('Save expense');
  expect(await screen.findByText('1 expense added')).toBeOnTheScreen();
  expect([...mockMoneyEntries.values()]).toEqual([expect.objectContaining({
    name: 'Train ticket', category: 'Train', satang: 1250, dateKey: '2027-01-06',
  })]);
});

test('shows scan failure for a Money photo, keeps review after canceling Photos and accepts a clear replacement', async () => {
  mockMoneyPhotoDigest();
  const poor = moneyPhotoFixture('file:///poor-fixture.png', 7);
  const clear = moneyPhotoFixture('file:///clear-fixture.png', 8);
  const pick = jest.mocked(launchImageLibraryAsync);
  pick.mockResolvedValueOnce({ canceled: false, assets: [poor] });
  pick.mockResolvedValueOnce({ canceled: true, assets: null });
  pick.mockResolvedValueOnce({ canceled: false, assets: [clear] });
  jest.mocked(createSlipReader)
    .mockResolvedValueOnce(async () => null)
    .mockResolvedValueOnce(async () => 'Paid to: Example shop\nAmount: 54.07 THB');
  await renderMoneyTestApp();
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  await press('Money');
  await press('Import slips');
  await press('Open Photos');
  expect(await screen.findByRole('header', { name: 'Scan failed' })).toBeOnTheScreen();
  await press('Choose another photo');
  expect(screen.getByRole('header', { name: 'Scan failed' })).toBeOnTheScreen();
  await press('Choose another photo');
  expect(await screen.findByRole('header', { name: 'Review slip' })).toBeOnTheScreen();
  expect(screen.getByLabelText('Slip 1 Expense name')).toHaveDisplayValue('Example shop');
  expect(screen.getByLabelText('Slip 1 Amount (THB)')).toHaveDisplayValue('54.07');
  expect(mockMoneyEntries.size).toBe(0);
});

test('keeps categories, transactions, and the monthly limit reachable in the narrow Money report', async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 4, 12) });
  mockMoneyEntries.set('lunch', { id: 'lunch', dateKey: '2027-01-04', category: 'Food', satang: 12500, kind: 'expense' });
  await renderMoneyTestApp(320, 2);
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  await press('Money');
  await press('Overview');
  expect(await screen.findByText('Net')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Set monthly limit' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Transactions' })).toBeOnTheScreen();
  await press('Categories');
  await press('Food, ฿125');
  expect(await screen.findByText('฿125.00 spent')).toBeOnTheScreen();
  await press('Back');
  await press('Back');
  await press('Back');
  expect(screen.getByRole('button', { name: 'Add transaction' })).toBeOnTheScreen();
});

test('undoes an acknowledged Money correction and rejects undo after a newer edit', async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 4, 12) });
  const original: Transaction = { id: 'meal', category: 'Food', dateKey: '2027-01-04', kind: 'expense', satang: 8705 };
  mockMoneyEntries.set(original.id, original);
  await renderMoneyTestApp();
  const user = userEvent.setup();
  const press = (name: string | RegExp) => user.press(screen.getByRole('button', { name }));
  await press('Money');

  await press(/^Edit expense, Food/);
  await fireEvent.changeText(screen.getByLabelText('Expense name'), 'Lunch');
  await fireEvent.changeText(screen.getByLabelText('Amount (THB)'), '80');
  await press('Save correction');
  expect(await screen.findByRole('header', { name: 'Correction saved' })).toBeOnTheScreen();
  expect(screen.getByText('Lunch ฿80.00')).toBeOnTheScreen();
  expect(await screen.findByText('Daily spending')).toBeOnTheScreen();
  await press('Undo correction');
  expect(await screen.findByText('Net −฿87.05')).toBeOnTheScreen();
  expect(mockMoneyEntries.get(original.id)).toEqual(original);

  await press(/^Edit expense, Food/);
  await fireEvent.changeText(screen.getByLabelText('Amount (THB)'), '80');
  await press('Save correction');
  const newer = { ...original, name: 'Later edit', satang: 9900 };
  mockMoneyEntries.set(original.id, newer);
  await press('Undo correction');
  expect(screen.getByRole('alert')).toHaveTextContent(/This transaction changed after the correction/);
  expect(screen.getByRole('button', { name: 'Undo correction' })).toBeDisabled();
  expect(mockMoneyEntries.get(original.id)).toEqual(newer);
});

test.each(appThemes)('monthly spending bars and signed Money groups stay readable at large text in $name', async ({ scheme, palette }) => {
  jest.useFakeTimers({ now: new Date(2027, 0, 4, 12) });
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  mockMoneyEntries.set('old', { id: 'old', dateKey: '2026-12-31', category: 'Travel', satang: 5500, kind: 'expense' });
  mockMoneyEntries.set('food', { id: 'food', dateKey: '2027-01-01', category: 'Food', satang: 15000, kind: 'expense' });
  mockMoneyEntries.set('pay', { id: 'pay', dateKey: '2027-01-02', category: 'Salary', satang: 90000, kind: 'income' });
  await renderMoneyTestApp(320, 2);
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await press('Money');
  expect(await screen.findByText('Net ฿750.00')).toBeOnTheScreen();
  expect(screen.getAllByRole('header', { name: /January 2027/ })).toEqual([
    screen.getByRole('header', { name: '2 January 2027' }), screen.getByRole('header', { name: '1 January 2027' }),
  ]);
  expect(screen.getByText('Day net +฿900.00')).toBeOnTheScreen();
  expect(screen.getByLabelText('Day net positive ฿900.00')).toBeOnTheScreen();
  expect(screen.getByText('Day net −฿150.00')).toBeOnTheScreen();
  expect(screen.getByLabelText('Day net negative ฿150.00')).toBeOnTheScreen();
  expect(screen.getByText('+฿900.00')).toBeOnTheScreen();
  expect(screen.getByText('−฿150.00')).toBeOnTheScreen();
  expect(screen.getByText('Dec')).toHaveStyle({ color: palette.muted });
  expect(screen.getByText('Jan')).toHaveStyle({ color: palette.text });
  expect(screen.getByText('2027')).toBeOnTheScreen();
  expect(screen.queryByText('Travel')).toBeNull();
  await press('December 2026, spent ฿55');
  expect(await screen.findByText('Travel')).toBeOnTheScreen();
  expect(screen.queryByText('Food')).toBeNull();
  await press('Overview');
  expect(await screen.findByLabelText('Expenses ฿150.00')).toBeOnTheScreen();
  expect(screen.getByText('1 Jan', { includeHiddenElements: true })).toHaveStyle({ color: palette.muted });
  expect(screen.getByText('31 Jan', { includeHiddenElements: true })).toBeOnTheScreen();
  for (const [day, date, amount] of [['01', '1 Jan', '฿150'], ['11', '11 Jan', '฿0'], ['21', '21 Jan', '฿0'], ['31', '31 Jan', '฿0']]) {
    const bar = within(screen.getByLabelText(`${date}, ${amount}`));
    expect(bar.getByTestId(`money-spending-tick-2027-01-${day}`)).toHaveStyle({ backgroundColor: palette.muted });
  }
  expect(within(screen.getByLabelText('2 Jan, ฿0')).queryByTestId(/^money-spending-tick/)).toBeNull();
  await press('Choose month');
  await press('Previous year');
  await press('December 2026');
  expect(await screen.findByLabelText('Expenses ฿55.00')).toBeOnTheScreen();
  await press('Back');
  expect(screen.getByText('December 2026')).toBeOnTheScreen();
});

test('Money month picker keeps the list independent of Overview and defaults current entries to today', async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 4, 12) });
  mockMoneyEntries.set('sale', { id: 'sale', dateKey: '2027-01-03', category: 'Food', satang: 12000, kind: 'expense' });
  await renderMoneyTestApp();
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await press('Money');
  expect(await screen.findByText('Monthly spending')).toBeOnTheScreen();
  expect(screen.queryByText('Monthly budget · 2027-01')).toBeNull();
  expect(screen.getByText('Day net −฿120.00')).toBeOnTheScreen();
  await press('Choose month');
  await press('Previous year');
  await press('December 2026');
  await press('Choose month');
  await press('Next year');
  await press('Back');
  expect(screen.getByText('December 2026')).toBeOnTheScreen();
  await press('Overview');
  expect(await screen.findByText('Daily spending')).toBeOnTheScreen();
  expect(screen.getByLabelText('Expenses ฿120.00')).toBeOnTheScreen();
  expect(screen.getByText('฿120.00 · 100%')).toBeOnTheScreen();
  await press('Choose month');
  await press('February 2027');
  expect(screen.getByText('February 2027')).toBeOnTheScreen();
  await press('Back');
  expect(screen.getByText('December 2026')).toBeOnTheScreen();
  await press('Choose month');
  await press('This month');
  expect(await screen.findByText('3 January 2027')).toBeOnTheScreen();
  await press('Add transaction');
  expect(screen.getByRole('button', { name: 'Date' })).toHaveAccessibilityValue({ text: '4 Jan 2027' });
});

test('reconciles Money spending and opens only the selected category expenses for the period', async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 11, 12) });
  const entries: Transaction[] = [
    { id: 'travel', dateKey: '2027-01-06', kind: 'expense', category: 'Travel', satang: 5000 },
    { id: 'food-1', dateKey: '2027-01-10', kind: 'expense', category: 'Food', satang: 12000 },
    { id: 'food-2', dateKey: '2027-01-04', kind: 'expense', category: 'Food', satang: 8000 },
    { id: 'food-income', dateKey: '2027-01-08', kind: 'income', category: 'Food', satang: 100000 },
    { id: 'next-month', dateKey: '2027-02-11', kind: 'expense', category: 'Food', satang: 9900 },
  ];
  for (const entry of entries) mockMoneyEntries.set(entry.id, entry);
  await renderMoneyTestApp();
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  await press('Money');
  await press('Overview');

  expect(await screen.findByText('Net ฿750.00')).toBeOnTheScreen();
  expect(within(screen.getByLabelText('Period totals')).getByText('฿1,000.00')).toBeOnTheScreen();
  expect(within(screen.getByLabelText('Period totals')).getByText('฿250.00')).toBeOnTheScreen();
  const categories = within(screen.getByLabelText('Spending by category'));
  const food = categories.getByRole('button', { name: 'Food, ฿200' });
  const travel = categories.getByRole('button', { name: 'Travel, ฿50' });
  expect(categories.getAllByRole('button')).toEqual([food, travel]);
  await user.press(food);

  const details = within(screen.getByLabelText('Food transactions'));
  expect(details.getByRole('header', { name: 'Food' })).toBeOnTheScreen();
  expect(details.getByText('January 2027')).toBeOnTheScreen();
  expect(details.getByText('฿200.00 spent')).toBeOnTheScreen();
  expect(details.getByRole('button', { name: 'Edit expense, Food, ฿120, 2027-01-10' })).toBeOnTheScreen();
  expect(details.getByRole('button', { name: 'Edit expense, Food, ฿80, 2027-01-04' })).toBeOnTheScreen();
  expect(details.queryByText('Travel')).toBeNull();
  expect(details.queryByRole('button', { name: /Edit income/ })).toBeNull();
  expect(details.queryByRole('button', { name: /2027-02-11/ })).toBeNull();

  await press('Add expense');
  expect(screen.getByLabelText('Category')).toHaveDisplayValue('Food');
  await press('Cancel');

  await press('Back');
  expect(screen.queryByLabelText('Food transactions')).toBeNull();
  expect(screen.getByText('January 2027')).toBeOnTheScreen();
  expect(screen.getByText('Net ฿750.00')).toBeOnTheScreen();
});

test('edits, moves and confirms deletion of Money transactions while preserving other entries', async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 4, 12) });
  const entries: Transaction[] = [
    { id: 'travel', dateKey: '2027-01-04', kind: 'expense', category: 'Travel', satang: 5000 },
    { id: 'food-1', dateKey: '2027-01-04', kind: 'expense', category: 'Food', satang: 12000 },
    { id: 'food-2', dateKey: '2027-01-05', kind: 'expense', category: 'Food', satang: 8000 },
    { id: 'salary', dateKey: '2027-01-04', kind: 'income', category: 'Salary', satang: 100000 },
  ];
  for (const entry of entries) mockMoneyEntries.set(entry.id, entry);
  await renderMoneyTestApp();
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  await press('Money');
  await press('Overview');
  expect(await screen.findByText('Net ฿750.00')).toBeOnTheScreen();
  await press('Food, ฿200');
  await user.press(within(screen.getByLabelText('Food transactions')).getByRole('button', { name: 'Edit expense, Food, ฿80, 2027-01-05' }));
  expect(screen.getByRole('header', { name: 'Edit expense' })).toBeOnTheScreen();
  expect(screen.getByDisplayValue('80.00')).toBeOnTheScreen();
  await fireEvent.changeText(screen.getByLabelText('Category'), 'Travel');
  await press('Save correction');
  expect(await screen.findByRole('header', { name: 'Correction saved' })).toBeOnTheScreen();
  await press('Done');
  expect(await screen.findByRole('button', { name: 'Food, ฿120' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Travel, ฿130' })).toBeOnTheScreen();
  expect(screen.getByText('Net ฿750.00')).toBeOnTheScreen();

  await press('Transactions');
  await press('Edit expense, Travel, ฿80, 2027-01-05');
  await press('Date');
  await chooseDayParts(press, { Month: 'February' });
  await user.press(within(screen.getByTestId('day-picker-sheet')).getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('button', { name: 'Date' })).toHaveAccessibilityValue({ text: '5 Jan 2027' });
  expect(screen.getByLabelText('Category')).toHaveDisplayValue('Travel');
  expect(screen.getByLabelText('Amount (THB)')).toHaveDisplayValue('80.00');
  await press('Date');
  await chooseDayParts(press, { Month: 'February', Day: '11' });
  await press('Use date');
  jest.mocked(localMoney.correct).mockImplementationOnce(async (_original, entry) => {
    mockMoneyEntries.set(entry.id, entry);
    throw new Error('Lost write acknowledgement');
  });
  await press('Save correction');
  expect(screen.getByRole('alert')).toHaveTextContent(/Could not confirm this expense was saved/);
  const dateField = screen.getByRole('button', { name: 'Date' });
  expect(dateField).toHaveAccessibilityValue({ text: '11 Feb 2027' });
  expect(dateField).toBeDisabled();
  await press('Retry save');
  await press('Done');
  await press('Back');
  expect(await screen.findByText('Net −฿80.00')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Travel, ฿80' })).toBeOnTheScreen();
  expect(mockMoneyEntries.size).toBe(4);
  expect(mockMoneyEntries.get('food-2')).toMatchObject({ id: 'food-2', category: 'Travel', dateKey: '2027-02-11' });
  await press('Choose month');
  await press('January 2027');
  expect(await screen.findByText('Net ฿830.00')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Travel, ฿50' })).toBeOnTheScreen();

  await press('Transactions');
  await press('Edit income, Salary, ฿1,000, 2027-01-04');
  await fireEvent.changeText(screen.getByLabelText('Amount (THB)'), '900');
  await press('Save correction');
  await press('Done');
  expect(await screen.findByText('+฿900.00')).toBeOnTheScreen();
  await press('Edit expense, Travel, ฿50, 2027-01-04');
  await press('Remove expense');
  expect(screen.getByRole('header', { name: 'Remove expense?' })).toBeOnTheScreen();
  expect(screen.getByText('This changes the totals for 4 January.')).toBeOnTheScreen();
  await press('Cancel');
  expect(mockMoneyEntries.has('travel')).toBe(true);
  expect(screen.getByRole('header', { name: 'Edit expense' })).toBeOnTheScreen();
  await press('Remove expense');
  jest.mocked(localMoney.remove).mockImplementationOnce(async (id) => {
    mockMoneyEntries.delete(id);
    throw new Error('Lost delete acknowledgement');
  });
  await press('Remove expense');
  expect(screen.getByRole('alert')).toHaveTextContent('Could not delete expense. Try again.');
  await press('Remove expense');
  await press('Back');
  expect(await screen.findByText('Net ฿780.00')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Travel, ฿50' })).toBeNull();
  expect([...mockMoneyEntries.keys()]).toEqual(['food-1', 'food-2', 'salary']);
  await press('Choose month');
  await press('February 2027');
  expect(await screen.findByText('Net −฿80.00')).toBeOnTheScreen();
});

test.each(appThemes)('shows the More destinations and returns to the same Planner date in $name', async ({ scheme, palette }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  jest.spyOn(ReactNative.Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 2, fontScale: 1 });
  jest.useFakeTimers({ now: new Date(2026, 11, 31, 12) });
  await renderRouter('./src/app', { initialUrl: '/planner?date=2026-12-30' });
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));
  const selectedDate = plannerDateButton('2026-12-30');
  const requests = jest.mocked(localAppointments.list).mock.calls.length;
  expect(selectedDate).toBeSelected();

  await press('More');
  const panel = screen.getByTestId('more-drawer-panel');
  expect(panel.props.accessibilityViewIsModal).toBe(true);
  expect(panel).toHaveStyle({ backgroundColor: palette.background, width: '78%' });
  expect(screen.queryByRole('header', { name: 'Wednesday' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
  const drawer = within(panel);
  const row = (name: string) => drawer.getByRole('button', { name });
  expect(drawer.getAllByRole('button')).toEqual([
    'Close More', 'Habits', 'Planner', 'Nutrition', 'Money', 'Notes', 'Reflection', 'Backup', 'Week review', 'Return to Planner',
  ].map(row));
  expect(row('Planner')).toBeSelected();
  expect(within(row('Planner')).getByText('Planner')).toHaveStyle({ fontWeight: '700' });
  expect(drawer.getAllByRole('button', { selected: true })).toEqual([row('Planner')]);
  expect(screen).toHavePathnameWithParams('/planner?date=2026-12-30');
  await press('Return to Planner');
  expect(screen.queryByRole('header', { name: 'More' })).toBeNull();
  expect(screen).toHavePathnameWithParams('/planner?date=2026-12-30');
  expect(plannerDateButton('2026-12-30')).toBeSelected();
  expect(jest.mocked(localAppointments.list).mock.calls).toHaveLength(requests);

  for (const [name, pathname] of [['Habits', '/'], ['Nutrition', '/nutrition'], ['Money', '/money'], ['Planner', '/planner']]) {
    await press('More');
    await press(name);
    expect(screen).toHavePathname(pathname);
    await press('More');
    expect(screen.getByRole('button', { name })).toBeSelected();
    await press(`Return to ${name}`);
  }
});

test('keeps More actions reachable with large text and preserves the selected Planner child', async () => {
  jest.spyOn(ReactNative.Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 1.8 });
  jest.useFakeTimers({ now: new Date(2026, 11, 31, 12) });
  await renderRouter('./src/app', { initialUrl: '/planner/calendar?date=2027-01-01' });
  const user = userEvent.setup();
  const press = (name: string) => user.press(screen.getByRole('button', { name }));

  await press('More');
  const panel = screen.getByTestId('more-drawer-panel');
  expect(panel).toHaveStyle({ width: '87%' });
  const drawer = within(panel);
  expect(drawer.getByText('Nutrition').props.numberOfLines).toBeUndefined();
  expect(drawer.getByText('‹ Return to Planner').props.numberOfLines).toBeUndefined();
  expect(drawer.getByRole('button', { name: 'Close More' })).toBeEnabled();
  expect(drawer.getByRole('button', { name: 'Planner' })).toBeSelected();
  await press('Planner');
  expect(screen.queryByRole('header', { name: 'More' })).toBeNull();
  expect(screen).toHavePathnameWithParams('/planner/calendar?date=2027-01-01');
  expect(plannerDateButton('2027-01-01')).toBeSelected();

  await press('More');
  await press('Return to Planner');
  expect(screen).toHavePathnameWithParams('/planner/calendar?date=2027-01-01');
  await press('Back');
  expect(screen).toHavePathnameWithParams('/planner?date=2027-01-01');
});

test('opens More from a deliberate Planner edge swipe and returns without leaving the current date', async () => {
  const panResponder = jest.spyOn(ReactNative.PanResponder, 'create');
  await renderRouter('./src/app', { initialUrl: '/planner?date=2026-12-30' });
  const user = userEvent.setup();
  const config = panResponder.mock.calls.at(-1)?.[0];
  if (!config) throw new Error('Missing the More gesture responder');
  const swipe = (startX: number, distance: number, vertical = 0) => {
    const event = (pageX: number, pageY: number) => ({
      nativeEvent: { pageX, pageY, touches: [{ pageX, pageY }] },
    } as unknown as ReactNative.GestureResponderEvent);
    const gestureState = {} as ReactNative.PanResponderGestureState;
    config.onStartShouldSetPanResponderCapture?.(event(startX, 160), gestureState);
    const end = event(startX + distance, 160 + vertical);
    if (config.onMoveShouldSetPanResponderCapture?.(end, gestureState)) config.onPanResponderRelease?.(end, gestureState);
  };

  await act(async () => { swipe(22, 110); swipe(40, 75); swipe(40, 110, 35); });
  expect(screen.queryByRole('header', { name: 'More' })).toBeNull();
  await act(async () => { swipe(40, 76); });
  expect(screen.getByRole('button', { name: 'Planner' })).toBeSelected();
  await user.press(screen.getByRole('button', { name: 'Return to Planner' }));
  expect(screen).toHavePathnameWithParams('/planner?date=2026-12-30');
  expect(plannerDateButton('2026-12-30')).toBeSelected();
});

test('opens and dismisses More and returns to the selected week for its review', async () => {
  jest.spyOn(ReactNative.Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 2, fontScale: 1 });
  jest.useFakeTimers({ now: new Date(2026, 11, 30, 12) });
  await renderRouter('./src/app');
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));
  const now = new Date();
  expect(screen.getByLabelText(habitWeekLabel(now, 0))).toBeOnTheScreen();
  await press('Previous week');
  expect(screen.getByLabelText(habitWeekLabel(now, -1))).toBeOnTheScreen();

  expect(screen.queryByRole('button', { name: 'Backup' })).toBeNull();
  expect(screen.getByRole('button', { name: 'More' }).props.accessibilityState).toMatchObject({ expanded: false });
  await press('More');
  expect(screen.getByRole('header', { name: 'More' })).toBeOnTheScreen();
  expect(screen.queryByRole('header', { name: habitWeekLabel(now, -1) })).toBeNull();
  await press('Close More');
  expect(screen.queryByRole('header', { name: 'More' })).toBeNull();

  await press('Planner');
  await press('More');
  await fireEvent.press(screen.getByTestId('more-backdrop', { includeHiddenElements: true }));
  expect(screen.queryByRole('header', { name: 'More' })).toBeNull();
  expect(screen).toHavePathname('/planner');

  await press('More');
  await fireEvent(screen.getByTestId('more-drawer'), 'requestClose');
  expect(screen.queryByRole('header', { name: 'More' })).toBeNull();
  expect(screen).toHavePathname('/planner');

  await press('More');
  await fireEvent(screen.getByTestId('more-drawer-panel'), 'accessibilityEscape');
  expect(screen.queryByRole('header', { name: 'More' })).toBeNull();

  await press('More');
  await press('Week review');
  expect(screen.getByRole('header', { name: 'Weekly review' })).toBeOnTheScreen();
  expect(screen.getByLabelText(habitWeekLabel(now, -1))).toBeOnTheScreen();
  expect(screen).toHavePathnameWithParams('/');
  await press('Back to habits');
  expect(screen.queryByRole('header', { name: 'Weekly review' })).toBeNull();

  await press('Stretch history');
  expect(screen.getByRole('header', { name: 'Stretch' })).toBeOnTheScreen();
  await press('More');
  await press('Week review');
  expect(screen.getByRole('header', { name: 'Weekly review' })).toBeOnTheScreen();
  expect(screen.getByLabelText(habitWeekLabel(now, -1))).toBeOnTheScreen();

  await press('Back to habits');
  await press('Manage habits');
  await press('Archived habits');
  expect(screen.getByRole('header', { name: 'Archived habits' })).toBeOnTheScreen();
  await press('More');
  await press('Week review');
  expect(screen.queryByRole('header', { name: 'Archived habits' })).toBeNull();
  expect(screen.getByRole('header', { name: 'Weekly review' })).toBeOnTheScreen();
  expect(screen.getByLabelText(habitWeekLabel(now, -1))).toBeOnTheScreen();
});

test.each(appThemes)('records, changes and revisits a separate mood for each local date from More in $name', async ({ scheme, palette }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  jest.useFakeTimers({ now: new Date(2027, 0, 1, 0, 5) });
  await renderRouter('./src/app');
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));
  const mood = (name: string) => screen.findByRole('radio', { name });

  expect(screen.queryByRole('button', { name: 'Reflection' })).toBeNull();
  await press('More');
  await press('Reflection');
  expect(screen).toHavePathname('/reflection');
  expect(screen.getByRole('header', { name: 'Reflection' })).toHaveStyle({ color: palette.text });
  expect(screen.getByRole('header', { name: plannerDateLabel('2027-01-01') })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Next day' })).toBeDisabled();
  await user.press(await mood('Good'));
  expect(await mood('Good')).toBeChecked();
  await user.press(await mood('Great'));
  expect(await mood('Great')).toBeChecked();
  expect(await mood('Good')).not.toBeChecked();

  await press('Previous day');
  expect(screen.getByRole('header', { name: plannerDateLabel('2026-12-31') })).toBeOnTheScreen();
  expect(await mood('Great')).not.toBeChecked();
  await user.press(await mood('Low'));
  expect(await mood('Low')).toBeChecked();
  await press('Next day');
  expect(await mood('Great')).toBeChecked();
  await press('Previous day');
  expect(await mood('Low')).toBeChecked();
  await press('Today');
  expect(await mood('Great')).toBeChecked();

  await press('Habits');
  await press('More');
  await press('Reflection');
  expect(await mood('Great')).toBeChecked();
});

test('recovers a failed mood read and retries a failed mood write on its original date across midnight', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 31, 23, 59, 50) });
  const read = jest.mocked(localReflection.read);
  const write = jest.mocked(localReflection.saveMood);
  read.mockRejectedValueOnce(new Error('Database open failed'));
  write.mockRejectedValueOnce(new Error('Database write failed'));
  await renderRouter('./src/app', { initialUrl: '/reflection' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));

  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load/);
  expect(screen.queryByRole('radio', { name: 'Okay' })).toBeNull();
  await press('Retry loading mood');
  const radio = await screen.findByRole('radio', { name: 'Okay' });
  await user.press(radio);
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not confirm/);
  expect(radio).not.toBeChecked();

  await act(async () => { jest.advanceTimersByTime(12_000); });
  await press('Retry saving mood');
  expect(write.mock.calls.slice(-2)).toEqual([['2026-12-31', 'okay'], ['2026-12-31', 'okay']]);
  expect(await screen.findByRole('radio', { name: 'Okay' })).toBeChecked();
  expect(screen.queryByRole('alert')).toBeNull();
  await press('Today');
  expect(screen.getByRole('header', { name: plannerDateLabel('2027-01-01') })).toBeOnTheScreen();
  expect(await screen.findByRole('radio', { name: 'Okay' })).not.toBeChecked();
});

test('reconciles an unconfirmed mood before editing or deleting a saved reflection', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 31, 23, 59, 45) });
  const dateKey = '2026-12-31';
  const text = 'Prior reflection';
  mockReflectionRows.set(dateKey, { mood: 'good', text });
  await renderRouter('./src/app', { initialUrl: '/reflection' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));
  const mood = async (name: string) => screen.findByRole('radio', { name });
  const reload = jest.mocked(localReflection.read);
  const save = jest.mocked(localReflection.saveMood);
  const before = save.mock.calls.length;

  expect(await mood('Good')).toBeChecked();
  save.mockImplementationOnce(async (date, value) => {
    mockReflectionRows.set(date, { mood: value, text });
    throw new Error('Mood write acknowledgement lost');
  });
  reload.mockRejectedValueOnce(new Error('Could not read committed mood'));
  await user.press(await mood('Great'));
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not confirm/);
  expect(screen.getByRole('button', { name: 'Edit reflection' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Delete entry' })).toBeDisabled();
  expect(await mood('Low')).toBeDisabled();
  expect(screen.getByText(text)).toBeOnTheScreen();

  await act(async () => { jest.advanceTimersByTime(20_000); });
  expect(screen.getByRole('header', { name: plannerDateLabel(dateKey) })).toBeOnTheScreen();
  reload.mockRejectedValueOnce(new Error('Still cannot read committed mood'));
  await press('Reload mood');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not confirm/);
  expect(screen.getByRole('button', { name: 'Retry saving mood' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Edit reflection' })).toBeDisabled();
  await press('Reload mood');
  expect(await mood('Great')).toBeChecked();
  expect(save.mock.calls.slice(before)).toEqual([[dateKey, 'great']]);
  expect(screen.queryByRole('alert')).toBeNull();
  await press('Edit reflection');
  const input = screen.getByLabelText('Reflection (optional)');
  expect(input).toHaveDisplayValue(text);
  await user.type(input, ' updated');
  await press('Save reflection');
  expect(await screen.findByText(text + ' updated')).toBeOnTheScreen();
  expect(await mood('Great')).toBeChecked();
});

test('keeps an open reflection bound to its selected calendar day after a time zone change', async () => {
  const localMidnight = new Date(2026, 11, 30);
  jest.useFakeTimers({ now: new Date(2026, 11, 30, 0, 30) });
  const dateKey = '2026-12-30';
  const previousKey = '2026-12-29';
  mockReflectionRows.set(dateKey, { mood: 'good', text: 'Current day' });
  mockReflectionRows.set(previousKey, { mood: 'low', text: 'Prior day entry' });
  await renderRouter('./src/app', { initialUrl: '/reflection' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));
  const write = jest.mocked(localReflection.saveText);
  const remove = jest.mocked(localReflection.remove);
  await screen.findByText('Current day');
  await press('Edit reflection');

  // Reinterpret the original selected instant as the previous day in the new zone.
  const readDayOfMonth = Date.prototype.getDate;
  const firstHour = localMidnight.getTime();
  jest.spyOn(Date.prototype, 'getDate').mockImplementation(function (this: Date) {
    const instant = this.getTime();
    return instant >= firstHour && instant < firstHour + 3_600_000 ? 29 : readDayOfMonth.call(this);
  });
  const input = screen.getByLabelText('Reflection (optional)');
  await user.clear(input);
  await user.type(input, 'Current day updated');
  await press('Save reflection');
  expect(write).toHaveBeenLastCalledWith(dateKey, 'Current day updated');
  expect(await screen.findByText('Current day updated')).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: plannerDateLabel(dateKey) })).toBeOnTheScreen();
  await press('Delete entry');
  await press('Confirm delete');
  expect(remove).toHaveBeenLastCalledWith(dateKey);
  expect(mockReflectionRows.get(previousKey)).toEqual({ mood: 'low', text: 'Prior day entry' });
  await press('Previous day');
  expect(await screen.findByText('Prior day entry')).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: plannerDateLabel(previousKey) })).toBeOnTheScreen();
});

test.each(appThemes)('adds, edits, clears and confirms deletion of a dated reflection in $name', async ({ scheme, palette }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  jest.useFakeTimers({ now: new Date(2027, 0, 1, 0, 5) });
  await renderRouter('./src/app', { initialUrl: '/reflection' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));
  const pickMood = async (name: string) => user.press(await screen.findByRole('radio', { name }));
  const input = () => screen.getByLabelText('Reflection (optional)');

  await pickMood('Good');
  await press('Add reflection');
  expect(screen.getByRole('header', { name: 'Edit reflection' })).toHaveStyle({ color: palette.text });
  await user.type(input(), 'A quiet start');
  await press('Cancel');
  await press('Keep editing');
  expect(input()).toHaveDisplayValue('A quiet start');
  await press('Save reflection');
  expect(await screen.findByText('A quiet start')).toBeOnTheScreen();

  await press('Previous day');
  await pickMood('Low');
  await press('Add reflection');
  await user.type(input(), 'Yesterday only');
  await press('Save reflection');
  expect(await screen.findByText('Yesterday only')).toBeOnTheScreen();
  await press('Next day');
  expect(await screen.findByText('A quiet start')).toBeOnTheScreen();
  await press('Edit reflection');
  await user.clear(input());
  await user.type(input(), 'A better morning');
  await press('Save reflection');
  expect(await screen.findByText('A better morning')).toBeOnTheScreen();
  await press('Edit reflection');
  await user.clear(input());
  await press('Save reflection');
  expect(await screen.findByRole('button', { name: 'Add reflection' })).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Good' })).toBeChecked();

  await press('Delete entry');
  expect(screen.getByRole('header', { name: 'Delete this day’s entry?' })).toBeOnTheScreen();
  expect(screen.getByText(plannerDateLabel('2027-01-01'))).toBeOnTheScreen();
  await press('Cancel');
  expect(screen.getByRole('radio', { name: 'Good' })).toBeChecked();
  await press('Delete entry');
  await press('Confirm delete');
  expect(await screen.findByRole('radio', { name: 'Good' })).not.toBeChecked();
  expect(screen.queryByRole('button', { name: 'Delete entry' })).toBeNull();
  await press('Previous day');
  expect(await screen.findByText('Yesterday only')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Low' })).toBeChecked();
});

test.each(appThemes)('keeps a dirty reflection and reconciles missed save and delete acknowledgements in $name', async ({ scheme }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  jest.useFakeTimers({ now: new Date(2026, 11, 31, 23, 59, 45) });
  await renderRouter('./src/app', { initialUrl: '/reflection' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));
  const write = jest.mocked(localReflection.saveText);
  const remove = jest.mocked(localReflection.remove);
  const dateKey = '2026-12-31';
  const title = 'Keep this draft';

  await user.press(await screen.findByRole('radio', { name: 'Great' }));
  await press('Add reflection');
  await user.type(screen.getByLabelText('Reflection (optional)'), title);
  expect(screen.queryByRole('button', { name: 'Previous day' })).toBeNull();
  write.mockRejectedValueOnce(new Error('Could not write'));
  await press('Save reflection');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not confirm the reflection/);
  expect(screen.getByLabelText('Reflection (optional)')).toHaveDisplayValue(title);

  await press('Habits');
  await act(async () => { jest.advanceTimersByTime(20_000); });
  await press('More');
  await press('Reflection');
  expect(screen.getByText(plannerDateLabel(dateKey))).toBeOnTheScreen();
  expect(screen.getByLabelText('Reflection (optional)')).toHaveDisplayValue(title);
  write.mockImplementationOnce(async (date, text) => {
    mockReflectionRows.set(date, { mood: 'great', text });
    throw new Error('Write acknowledgement lost');
  });
  await press('Save reflection');
  expect(write.mock.calls.slice(-2)).toEqual([[dateKey, title], [dateKey, title]]);
  expect(await screen.findByText(title)).toBeOnTheScreen();
  expect(screen.queryByRole('alert')).toBeNull();
  await press('Today');
  expect(screen.getByRole('header', { name: plannerDateLabel('2027-01-01') })).toBeOnTheScreen();
  expect(await screen.findByRole('radio', { name: 'Great' })).not.toBeChecked();
  await press('Previous day');
  expect(await screen.findByText(title)).toBeOnTheScreen();

  await press('Delete entry');
  remove.mockRejectedValueOnce(new Error('Could not delete'));
  await press('Confirm delete');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Could not confirm deletion/);
  remove.mockImplementationOnce(async (date) => {
    mockReflectionRows.delete(date);
    throw new Error('Delete acknowledgement lost');
  });
  await press('Confirm delete');
  expect(remove.mock.calls.slice(-2)).toEqual([[dateKey], [dateKey]]);
  expect(await screen.findByRole('radio', { name: 'Great' })).not.toBeChecked();
  expect(screen.queryByRole('alert')).toBeNull();
});

test.each(appThemes)('opens Notes from More, retries a note across midnight and edits it on its original capture date in $name', async ({ scheme, palette }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  const captureDate = new Date(2026, 11, 31, 23, 59);
  jest.useFakeTimers({ now: captureDate });
  await renderRouter('./src/app');
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));
  await press('More');
  expect(screen.getByRole('header', { name: 'More' })).toHaveStyle({ color: palette.text });
  await press('Notes');
  expect(screen).toHavePathname('/notes');
  expect(screen.getByRole('header', { name: 'Notes' })).toHaveStyle({ color: palette.text });
  expect(screen.getByRole('button', { name: 'More' })).toBeSelected();
  expect(await screen.findByText('No notes yet')).toBeOnTheScreen();

  const beforeOpening = Date.now();
  await press('New note');
  const afterOpening = Date.now();
  await user.type(screen.getByLabelText('Note'), 'Keep this thought');
  jest.mocked(localNotes.create).mockImplementationOnce(async (note) => {
    mockNoteRows.set(note.id, note);
    throw new Error('Connection failed after writing');
  });
  await press('Save note');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Try again\./);
  expect(screen.getByLabelText('Note')).toHaveDisplayValue('Keep this thought');
  await press('Back');
  expect(screen.getByRole('header', { name: 'Discard changes?' })).toBeOnTheScreen();
  await press('Keep writing');
  expect(screen.getByLabelText('Note')).toHaveDisplayValue('Keep this thought');
  jest.setSystemTime(new Date(2027, 0, 1, 0, 1));
  await act(async () => jest.advanceTimersByTime(60_000));
  await press('Save note');

  expect(await screen.findByRole('header', { name: 'Yesterday' })).toBeOnTheScreen();
  const [[firstAttempt], [retry]] = jest.mocked(localNotes.create).mock.calls.slice(-2);
  expect(retry).toEqual(firstAttempt);
  expect(retry.dateKey).toBe('2026-12-31');
  expect(retry.createdAt).toBeGreaterThanOrEqual(beforeOpening);
  expect(retry.createdAt).toBeLessThanOrEqual(afterOpening);
  expect(mockNoteRows.size).toBe(1);

  await press('Open Keep this thought');
  expect(screen.getByText('31 Dec 2026')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Note')).toBeNull();
  await press('Edit');
  await user.clear(screen.getByLabelText('Note'));
  await user.type(screen.getByLabelText('Note'), 'An edited thought');
  await press('Save changes');
  expect(await screen.findByRole('header', { name: 'An edited thought' })).toBeOnTheScreen();
  expect(screen.getByText('31 Dec 2026')).toBeOnTheScreen();
  await press('Back to notes');
  expect(screen.getByRole('header', { name: 'Yesterday' })).toBeOnTheScreen();
});

test('keeps an unsaved note when asked and discards it only after confirmation', async () => {
  jest.mocked(localNotes.create).mockClear();
  await renderRouter('./src/app', { initialUrl: '/notes' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));

  await press('New note');
  await press('Save note');
  expect(screen.getByRole('alert')).toHaveTextContent('Enter a note.');
  await user.type(screen.getByLabelText('Note'), 'A draft');
  await press('Cancel');
  expect(screen.getByRole('header', { name: 'Discard changes?' })).toBeOnTheScreen();
  await press('Keep writing');
  expect(screen.getByLabelText('Note')).toHaveDisplayValue('A draft');
  await press('Cancel');
  await press('Discard draft');
  expect(await screen.findByText('No notes yet')).toBeOnTheScreen();
  expect(localNotes.create).not.toHaveBeenCalled();
});

test.each(['create', 'edit'] as const)('preserves a Notes draft after a rejected %s until explicit discard', async (mode) => {
  const original: Note = { id: 'existing-note', text: 'Original title\nOriginal body', dateKey: '2026-12-31', createdAt: 1798761000000, folderId: null };
  if (mode === 'edit') mockNoteRows.set(original.id, original);
  const create = jest.mocked(localNotes.create);
  const update = jest.mocked(localNotes.updateMatching);
  const write = mode === 'create' ? create : update;
  write.mockClear();
  await renderRouter('./src/app', { initialUrl: '/notes' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  if (mode === 'edit') {
    await press('Open Original title');
    await press('Edit');
    await user.clear(screen.getByLabelText('Note'));
    await user.clear(screen.getByLabelText('Note body'));
  } else {
    await press('New note');
  }
  await user.type(screen.getByLabelText('Note'), 'Pending title');
  await user.type(screen.getByLabelText('Note body'), 'Pending body');
  const save = mode === 'edit' ? 'Save changes' : 'Save note';
  write.mockRejectedValueOnce(new Error('Rejected before commit'));
  await press(save);
  expect(await screen.findByRole('alert')).toHaveTextContent(/Try again\./);
  await press('Cancel');
  expect(screen.getByRole('header', { name: 'Discard changes?' })).toBeOnTheScreen();
  await press('Keep writing');
  expect(screen.getByLabelText('Note')).toHaveDisplayValue('Pending title');
  expect(screen.getByLabelText('Note body')).toHaveDisplayValue('Pending body');
  expect(screen.getByRole('alert')).toHaveTextContent(/Try again\./);

  write.mockRejectedValueOnce(new Error('Still unavailable'));
  await press(save);
  expect(await screen.findByRole('alert')).toBeOnTheScreen();
  if (mode === 'create') expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
  else expect(update.mock.calls[1]).toEqual([original, 'Pending title\nPending body', null, true]);
  await press('Back');
  expect(screen.getByRole('header', { name: 'Discard changes?' })).toBeOnTheScreen();
  await press('Discard draft');
  if (mode === 'edit') {
    expect(await screen.findByRole('button', { name: 'Open Original title' })).toBeOnTheScreen();
    expect([...mockNoteRows.values()]).toEqual([original]);
  } else {
    expect(await screen.findByText('No notes yet')).toBeOnTheScreen();
    expect(mockNoteRows.size).toBe(0);
  }
  expect(write).toHaveBeenCalledTimes(2);
});

test('keeps a Notes draft and capture date when creating a folder from the picker', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 31, 23, 59) });
  await renderRouter('./src/app', { initialUrl: '/notes' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));
  await press('New note');
  await user.type(screen.getByLabelText('Note'), 'Library list');
  await user.type(screen.getByLabelText('Note body'), 'Bring the returns.');
  await press('Folder: No folder');
  await press('New folder');
  await user.type(screen.getByLabelText('Folder name'), 'Library');
  await press('Save folder');
  expect(await screen.findByRole('radio', { name: 'Library' })).toBeChecked();
  jest.setSystemTime(new Date(2027, 0, 1, 0, 1));
  await press('Use folder');
  expect(screen.getByLabelText('Note')).toHaveDisplayValue('Library list');
  expect(screen.getByLabelText('Note body')).toHaveDisplayValue('Bring the returns.');
  expect(screen.getByRole('button', { name: 'Folder: Library' })).toBeOnTheScreen();
  await press('Save note');
  expect(await screen.findByRole('button', { name: 'Open Library list' })).toBeOnTheScreen();
  expect([...mockNoteRows.values()]).toEqual([expect.objectContaining({
    text: 'Library list\nBring the returns.', dateKey: '2026-12-31', folderId: [...mockFolderRows.keys()][0],
  })]);
});

test('creates optional folders and filters assigned and unfiled notes independently of Planner', async () => {
  await renderRouter('./src/app', { initialUrl: '/notes' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));
  const taskWrites = jest.mocked(localTasks.save).mock.calls.length;
  const eventWrites = jest.mocked(localAppointments.save).mock.calls.length;

  await press('New note');
  await user.type(screen.getByLabelText('Note'), 'Loose thought');
  await press('Save note');
  expect(await screen.findByRole('button', { name: 'Open Loose thought' })).toBeOnTheScreen();

  await press('Folders');
  expect(within(screen.getByRole('button', { name: 'All notes' })).getByText('1')).toBeOnTheScreen();
  expect(within(screen.getByRole('button', { name: 'No folder' })).getByText('1')).toBeOnTheScreen();
  await press('New folder');
  await press('Save folder');
  expect(screen.getByRole('alert')).toHaveTextContent('Enter a folder name.');
  await user.type(screen.getByLabelText('Folder name'), 'Learning');
  jest.mocked(localNotes.createFolder).mockRejectedValueOnce(new Error('Database unavailable'));
  await press('Save folder');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Try again\./);
  expect(screen.getByLabelText('Folder name')).toHaveDisplayValue('Learning');
  await press('Save folder');

  await press('New folder');
  await user.type(screen.getByLabelText('Folder name'), 'learning');
  await press('Save folder');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Choose another name\./);
  expect(screen.getByRole('header', { name: 'Name already in use' })).toBeOnTheScreen();
  expect(screen.getByLabelText('Folder name')).toHaveDisplayValue('learning');
  await user.clear(screen.getByLabelText('Folder name'));
  await user.type(screen.getByLabelText('Folder name'), 'Ideas');
  await press('Rename folder');
  expect(within(await screen.findByRole('button', { name: 'Ideas' })).getByText('0')).toBeOnTheScreen();

  await press('Learning');
  expect(screen.getByText('No notes in this folder')).toBeOnTheScreen();
  await press('New note');
  expect(screen.getByRole('button', { name: 'Folder: Learning' })).toBeOnTheScreen();
  await user.type(screen.getByLabelText('Note'), 'A filed thought');
  await press('Save note');
  expect(await screen.findByRole('button', { name: 'Open A filed thought' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Open Loose thought' })).toBeNull();

  await press('Folders');
  await press('No folder');
  expect(screen.getByRole('button', { name: 'Open Loose thought' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Open A filed thought' })).toBeNull();
  await press('Folders');
  await press('All notes');
  expect(screen.getByRole('button', { name: 'Open A filed thought' })).toBeOnTheScreen();
  await press('Open Loose thought');
  await press('Edit');
  await press('Folder: No folder');
  await user.press(screen.getByRole('radio', { name: 'Learning' }));
  await press('Use folder');
  await press('Save changes');
  expect(await screen.findByRole('header', { name: 'Loose thought' })).toBeOnTheScreen();
  const learning = [...mockFolderRows.values()].find((folder) => folder.name === 'Learning');
  expect([...mockNoteRows.values()].every((note) => note.folderId === learning?.id)).toBe(true);
  expect(localTasks.save).toHaveBeenCalledTimes(taskWrites);
  expect(localAppointments.save).toHaveBeenCalledTimes(eventWrites);
});

test('combines live text, date and folder filters, moves a note and safely undoes one confirmed deletion', async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 4, 12) });
  const target: Note = { id: 'target-note', text: 'Target thought\nMore detail', dateKey: '2026-12-29', createdAt: 1798563600000, folderId: null };
  mockNoteRows.set(target.id, target);
  mockNoteRows.set('same-date', { ...target, id: 'same-date', text: 'Same date' });
  mockNoteRows.set('different-date', { ...target, id: 'different-date', text: 'Other date', dateKey: '2026-12-30' });
  mockFolderRows.set('learning', { id: 'learning', name: 'Learning' });
  const remove = jest.mocked(localNotes.removeMatching);
  remove.mockClear();
  await renderRouter('./src/app', { initialUrl: '/notes' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));
  const choose = async (name: string) => user.press(screen.getByRole('radio', { name }));
  expect(await screen.findByRole('button', { name: 'Open Other date' })).toBeOnTheScreen();
  await press('Folders');
  await press('No folder');
  await press('Search notes');
  await user.type(screen.getByLabelText('Search'), 'MORE DETAIL');
  expect(screen.getByRole('button', { name: 'Open Target thought' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Open Same date' })).toBeNull();
  await press('Filter by date');
  await chooseDayParts(press, { Year: '2026', Month: 'November' });
  await press('Day');
  expect(screen.queryByRole('button', { name: '31' })).toBeNull();
  await press('30');
  expect(screen.getByRole('header', { name: '0 matching notes' })).toBeOnTheScreen();
  await press('Back');
  expect(screen.getByLabelText('Search')).toHaveDisplayValue('MORE DETAIL');
  expect(screen.getByText('Any date')).toBeOnTheScreen();
  await press('Filter by date');
  await chooseDayParts(press, { Year: '2026', Month: 'December', Day: '29' });
  expect(screen.getByRole('header', { name: '1 matching note' })).toBeOnTheScreen();
  await press('Show results');
  expect(screen.getByLabelText('Search')).toHaveDisplayValue('MORE DETAIL');
  await press('Filter by date');
  await press('Clear');
  expect(screen.queryByRole('header', { name: /matching note/ })).toBeNull();
  await press('Show results');
  expect(screen.getByLabelText('Search')).toHaveDisplayValue('MORE DETAIL');
  expect(screen.getByText('Any date')).toBeOnTheScreen();
  await press('Show note');
  expect(screen.getByText('More detail')).toBeOnTheScreen();
  await press('Move note');
  await choose('Learning');
  await press('Cancel');
  expect(mockNoteRows.get(target.id)).toEqual(target);
  await press('Move note');
  await choose('Learning');
  expect(mockNoteRows.get(target.id)).toEqual(target);
  await press('Move to Learning');
  expect(await screen.findByRole('header', { name: 'Target thought' })).toBeOnTheScreen();
  expect(mockNoteRows.get(target.id)).toEqual({ ...target, folderId: 'learning' });
  await press('Back to search');
  expect(await screen.findByRole('header', { name: 'No matches' })).toBeOnTheScreen();
  await press('Clear filters');
  expect(screen.getByLabelText('Search')).toHaveDisplayValue('');
  expect(screen.getByText('Any date')).toBeOnTheScreen();
  await press('Back');
  await press('Folders');
  await press('Learning');
  await press('Open Target thought');
  await press('Delete note');
  expect(screen.getByRole('header', { name: 'Delete note?' })).toBeOnTheScreen();
  await press('Back');
  expect(screen.getByText('More detail')).toBeOnTheScreen();
  expect(remove).not.toHaveBeenCalled();
  await press('Delete note');
  await press('Confirm delete');
  expect(await screen.findByRole('header', { name: 'Note deleted' })).toBeOnTheScreen();
  expect(await screen.findByText('No notes in this folder')).toBeOnTheScreen();
  expect(remove).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledWith({ ...target, folderId: 'learning' }, false);
  expect(mockNoteRows.size).toBe(2);
  await press('Undo');
  expect(await screen.findByRole('button', { name: 'Open Target thought' })).toBeOnTheScreen();
  expect(mockNoteRows.get(target.id)).toEqual({ ...target, folderId: 'learning' });
  expect(mockNoteRows.size).toBe(3);
});

test.each([true, false])('reconciles cancellation of an unconfirmed delete (committed %s) without reissuing deletion', async (committed) => {
  const note: Note = { id: 'recovery-note', text: 'Retain this draft\nFull content', dateKey: '2027-01-01', createdAt: 1798761000000, folderId: 'filed' };
  mockNoteRows.set(note.id, note);
  mockFolderRows.set('filed', { id: 'filed', name: 'Library' });
  const remove = jest.mocked(localNotes.removeMatching);
  remove.mockClear();
  remove.mockImplementationOnce(async () => {
    if (committed) mockNoteRows.delete(note.id);
    throw new Error('Unconfirmed delete');
  });
  const list = jest.mocked(localNotes.list);
  await renderRouter('./src/app', { initialUrl: '/notes' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await press('Open Retain this draft');
  await press('Delete note');
  await press('Confirm delete');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn’t delete/);
  list.mockRejectedValueOnce(new Error('Read unavailable'));
  await press('Cancel');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn’t check/);
  expect(screen.getByRole('header', { name: 'Delete note?' })).toBeOnTheScreen();
  await press('Back');
  if (committed) {
    expect(await screen.findByRole('header', { name: 'Note deleted' })).toBeOnTheScreen();
    await press('Undo');
    expect(await screen.findByRole('button', { name: 'Open Retain this draft' })).toBeOnTheScreen();
  } else {
    expect(await screen.findByText('Full content')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  }
  expect(remove).toHaveBeenCalledTimes(1);
  expect(mockNoteRows.get(note.id)).toEqual(note);
});

test('virtualizes Notes search and date matches while counting every matching record', async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 4, 12) });
  const count = 200;
  for (let index = 0; index < count; index += 1) {
    const note: Note = {
      id: 'indexed-' + index, text: 'Indexed note ' + index, dateKey: '2027-01-01',
      createdAt: 1798847400000 + index, folderId: null,
    };
    mockNoteRows.set(note.id, note);
  }
  await renderRouter('./src/app', { initialUrl: '/notes' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await press('Search notes');
  await fireEvent.changeText(screen.getByLabelText('Search'), 'indexed');
  expect(screen.getByRole('header', { name: '200 results' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Open Indexed note 199' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Open Indexed note 0' })).toBeNull();
  await press('Filter by date');
  await chooseDayParts(press, { Year: '2027', Month: 'January', Day: '1' });
  expect(screen.getByRole('header', { name: '200 matching notes' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Show results' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Open Indexed note 199' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Open Indexed note 0' })).toBeNull();
});

test('opens the Planner month from a selected day, crosses a year, and returns to Today', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 31, 12) });
  await renderRouter('./src/app', { initialUrl: '/planner?date=2026-12-30' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));
  await press('Open calendar');
  expect(screen.getByRole('header', { name: new Date(2026, 11, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) })).toBeOnTheScreen();
  expect(plannerDateButton('2026-12-30')).toBeSelected();
  await press('Back');
  expect(screen).toHavePathnameWithParams('/planner?date=2026-12-30');

  await press('Open calendar');
  await press('Next month');
  expect(screen.getByRole('header', { name: new Date(2027, 0, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) })).toBeOnTheScreen();
  await user.press(plannerDateButton('2027-01-19'));
  expect(screen).toHavePathnameWithParams('/planner?date=2027-01-19');
  expect(screen.getByRole('header', { name: new Date(2027, 0, 19).toLocaleDateString(undefined, { weekday: 'long' }) })).toBeOnTheScreen();
  expect(plannerDateButton('2027-01-19')).toBeSelected();
  await press('Open calendar');
  await press('Go to today');
  expect(screen).toHavePathnameWithParams('/planner');
  expect(plannerDateButton('2026-12-31')).toBeSelected();
  await press('Open calendar');
  await press('Back');
  expect(screen).toHavePathnameWithParams('/planner');
});

test('returns from a Planner calendar deep link to the selected day', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 31, 12) });
  await renderRouter('./src/app', { initialUrl: '/planner/calendar?date=2027-01-01' });
  const user = userEvent.setup();
  expect(plannerDateButton('2027-01-01')).toBeSelected();
  await user.press(screen.getByRole('button', { name: 'Back' }));
  expect(screen).toHavePathnameWithParams('/planner?date=2027-01-01');
  expect(plannerDateButton('2027-01-01')).toBeSelected();
});

test('keeps adding tasks available when the Planner schedule fails to load', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 31, 12) });
  jest.mocked(localAppointments.list).mockRejectedValueOnce(new Error('Cannot read SQLite'));
  await renderRouter('./src/app', { initialUrl: '/planner' });
  const user = userEvent.setup();
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load events.');
  expect(screen.queryByText('Your day is clear.')).toBeNull();
  expect(screen.getByRole('button', { name: 'Add task' })).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Retry loading events' }));
  expect(await screen.findByText('Your day is clear.')).toBeOnTheScreen();
});

test('moves a Planner event across New Year and deletes it only after confirmation', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 31, 12) });
  await renderRouter('./src/app', { initialUrl: '/planner' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));
  const setField = async (label: string, value: string) => {
    if (label === 'Date (YYYY-MM-DD)') await press('Choose date');
    await user.clear(screen.getByLabelText(label));
    await user.type(screen.getByLabelText(label), value);
    if (label === 'Date (YYYY-MM-DD)') await press('Use date');
  };

  expect(await screen.findByText('No tasks planned')).toBeOnTheScreen();
  await press('Add event');
  await press('Save event');
  expect(screen.getByRole('alert')).toHaveTextContent('Enter an event title.');
  await setField('Event title', 'Checkup');
  await setField('Time (HH:MM)', '09:30');
  await setField('End time (HH:MM)', '09:15');
  await press('Save event');
  expect(screen.getByRole('alert')).toHaveTextContent('Choose an end time after the start time on the same day.');
  await setField('End time (HH:MM)', '10:15');
  await press('Save event');
  expect(await screen.findByRole('header', { name: 'Schedule' })).toBeOnTheScreen();
  expect(screen.getByText('45 min')).toBeOnTheScreen();

  await press('09:30 Checkup');
  await setField('Date (YYYY-MM-DD)', '2027-01-01');
  await press('Save changes');
  expect(await screen.findByText('No tasks planned')).toBeOnTheScreen();
  expect(screen.queryByRole('header', { name: 'Schedule' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Add event' })).toBeOnTheScreen();

  await press('Add event');
  await setField('Event title', 'Dinner');
  await setField('Time (HH:MM)', '19:00');
  await press('Save event');
  await screen.findByRole('button', { name: '19:00 Dinner' });
  await user.press(plannerDateButton('2027-01-01'));
  expect(screen).toHavePathnameWithParams('/planner?date=2027-01-01');
  await screen.findByRole('button', { name: '09:30 Checkup' });
  await press('09:30 Checkup');
  await press('Reschedule');
  expect(screen.getByRole('header', { name: 'Reschedule' })).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Choose date', value: { text: plannerDateLabel('2027-01-01') } })).toBeOnTheScreen();
  await press('Choose date');
  await press('Previous month');
  await user.press(screen.getAllByRole('button', { name: plannerDateLabel('2026-12-31') }).at(-1)!);
  expect(screen.getByRole('button', { name: 'Choose date', value: { text: plannerDateLabel('2026-12-31') } })).toBeOnTheScreen();
  expect(screen.getByLabelText('End time (HH:MM)')).toHaveDisplayValue('10:15');
  await press('Move to ' + new Date(2026, 11, 31).toLocaleDateString(undefined, { weekday: 'long' }));
  expect(screen).toHavePathnameWithParams('/planner?date=2026-12-31');
  await screen.findByRole('button', { name: '09:30 Checkup' });
  expect(screen.getByText('45 min')).toBeOnTheScreen();
  const events = screen.getAllByRole('button', { name: /^\d{2}:\d{2} / });
  expect(events.map(({ props }) => props.accessibilityLabel)).toEqual(['09:30 Checkup', '19:00 Dinner']);

  await press('Add task');
  await setField('Task title', 'Pack insurance card');
  await press('Show until');
  await user.press(screen.getByRole('radio', { name: 'End of start day' }));
  expect(screen.getByRole('button', { name: 'Show until', value: { text: 'End of start day' } })).toBeOnTheScreen();
  await press('Save task');
  await screen.findByRole('checkbox', { name: 'Complete Pack insurance card' });

  const removeEvent = jest.mocked(localAppointments.remove);
  await press('09:30 Checkup');
  await setField('Event title', 'Checkup draft');
  await press('Delete event');
  expect(screen.getByRole('header', { name: 'Delete event?' })).toBeOnTheScreen();
  expect(screen.getAllByText('Checkup')).toHaveLength(2);
  await press('Cancel');
  expect(screen.getByRole('header', { name: 'Edit event' })).toBeOnTheScreen();
  expect(screen.getByLabelText('Event title')).toHaveDisplayValue('Checkup draft');
  expect(removeEvent).not.toHaveBeenCalled();

  await press('Delete event');
  await press('Confirm delete');
  await screen.findByRole('button', { name: '19:00 Dinner' });
  expect(screen.queryByRole('button', { name: '09:30 Checkup' })).toBeNull();
  expect(removeEvent).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('checkbox', { name: 'Complete Pack insurance card' })).not.toBeChecked();

  await press('19:00 Dinner');
  await press('Delete event');
  await press('Confirm delete');
  expect(screen.queryByRole('header', { name: 'Schedule' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Add event' })).toBeOnTheScreen();
  expect(screen.getByRole('checkbox', { name: 'Complete Pack insurance card' })).not.toBeChecked();
});

test('browses complete Monday to Sunday weeks and returns to Today with narrow large text', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 30, 12) });
  const windowDimensions = jest.spyOn(ReactNative, 'useWindowDimensions');
  windowDimensions.mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 1.8 });
  try {
    await renderRouter('./src/app', { initialUrl: '/planner' });
    const user = userEvent.setup();
    const press = async (name: string) => user.press(screen.getByRole('button', { name }));
    const day = (key: string) => plannerDateButton(key);

    const week = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'];
    const labels = week.map(plannerDateLabel);
    const dateButtons = screen.getAllByRole('button')
      .filter(({ props }) => labels.includes(props.accessibilityLabel) && typeof props.accessibilityState?.selected === 'boolean');
    expect(dateButtons).toEqual(week.map(day));
    expect(day('2026-12-30')).toBeSelected();
    expect(screen.getByText(day('2027-01-03').props.accessibilityLabel)).toBeOnTheScreen();
    await user.press(day('2027-01-03'));
    expect(screen).toHavePathnameWithParams('/planner?date=2027-01-03');
    expect(day('2027-01-03')).toBeSelected();
    const selectedDate = new Date(2027, 0, 3).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    expect(screen.getByText(selectedDate)).toBeOnTheScreen();
    await press('Next week');
    expect(screen).toHavePathnameWithParams('/planner?date=2027-01-10');
    expect(day('2027-01-10')).toBeSelected();
    await press('Previous week');
    expect(day('2027-01-03')).toBeSelected();
    await press('Go to today');
    expect(screen).toHavePathnameWithParams('/planner');
    expect(day('2026-12-30')).toBeSelected();
  } finally {
    windowDimensions.mockRestore();
  }
});

test.each(appThemes)('creates, moves, completes, restores, and confirms deletion of a task without changing the schedule in $name', async ({ scheme, palette }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  jest.useFakeTimers({ now: new Date(2028, 0, 7, 12) });
  await renderRouter('./src/app', { initialUrl: '/planner' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));
  const set = async (label: string, value: string) => {
    if (label === 'Date (YYYY-MM-DD)') await press('Choose date');
    await user.clear(screen.getByLabelText(label));
    await user.type(screen.getByLabelText(label), value);
    if (label === 'Date (YYYY-MM-DD)') await press('Use date');
  };

  expect(await screen.findByText('No tasks planned')).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Today' })).toHaveStyle({ color: palette.text });
  expect(screen.queryByRole('header', { name: 'Schedule' })).toBeNull();
  await press('Add task');
  await set('Task title', 'Buy beans');
  await press('Save task');
  const active = await screen.findByRole('checkbox', { name: 'Complete Buy beans' });
  expect(active).not.toBeChecked();

  await press('Edit Buy beans');
  await set('Task title', 'Buy coffee beans');
  await set('Date (YYYY-MM-DD)', '2028-01-08');
  await press('Save task');
  await screen.findByText('No tasks planned');
  expect(screen.queryByRole('button', { name: 'Edit Buy coffee beans' })).toBeNull();

  await user.press(plannerDateButton('2028-01-08'));
  const movedTask = await screen.findByRole('checkbox', { name: 'Complete Buy coffee beans' });
  await press('Add event');
  await set('Event title', 'Dinner');
  await set('Time (HH:MM)', '20:00');
  await press('Save event');
  await screen.findByRole('button', { name: '20:00 Dinner' });

  await user.press(movedTask);
  await screen.findByText('All tasks complete');
  expect(screen.queryByRole('checkbox', { name: 'Complete Buy coffee beans' })).toBeNull();
  const completed = screen.getByRole('button', { name: 'Undo Buy coffee beans' });
  expect(completed).toBeOnTheScreen();
  expect(screen.queryByRole('checkbox')).toBeNull();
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
  await screen.findByText('No tasks planned');
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.getByRole('button', { name: '20:00 Dinner' })).toBeOnTheScreen();
  const headings = screen.getAllByRole('header').map(({ props }) => props.children);
  expect(headings).toEqual([new Date(2028, 0, 8).toLocaleDateString(undefined, { weekday: 'long' }), 'Schedule', 'To do']);
});

test('carries a single task across New Year and stops after its recorded completion day', async () => {
  jest.useFakeTimers({ now: new Date(2030, 11, 31, 12) });
  const original = 'From ' + new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  await renderRouter('./src/app', { initialUrl: '/planner' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));

  await press('Add task');
  await user.type(screen.getByLabelText('Task title'), 'Return the library book');
  await press('Save task');
  await screen.findByRole('button', { name: 'Edit Return the library book' });
  expect(screen.queryByText(original)).toBeNull();

  await user.press(plannerDateButton('2031-01-01'));
  expect(await screen.findByText(original)).toBeOnTheScreen();
  expect(screen.getAllByRole('checkbox', { name: 'Complete Return the library book' })).toHaveLength(1);

  await user.press(plannerDateButton('2031-01-02'));
  expect(await screen.findByText(original)).toBeOnTheScreen();
  expect(screen.queryByText('Yesterday')).toBeNull();
  expect(screen.getAllByRole('checkbox', { name: 'Complete Return the library book' })).toHaveLength(1);
  await user.press(screen.getByRole('checkbox', { name: 'Complete Return the library book' }));
  expect(screen.getByRole('button', { name: 'Undo Return the library book' })).toBeOnTheScreen();

  await user.press(plannerDateButton('2031-01-03'));
  await screen.findByText('No tasks planned');
  expect(screen.queryByRole('button', { name: 'Edit Return the library book' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Completed · 1' })).toBeNull();

  await user.press(plannerDateButton('2031-01-02'));
  expect(await screen.findByRole('button', { name: 'Undo Return the library book' })).toBeOnTheScreen();
  await user.press(plannerDateButton('2031-01-01'));
  expect(await screen.findByText(original)).toBeOnTheScreen();
  expect(screen.getByRole('checkbox', { name: 'Complete Return the library book' })).not.toBeChecked();
});

test('edits an expired task from All tasks and makes it visible again without creating a duplicate', async () => {
  jest.useFakeTimers({ now: new Date(2032, 11, 30, 12) });
  await renderRouter('./src/app', { initialUrl: '/planner' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));

  await press('Add task');
  await user.type(screen.getByLabelText('Task title'), 'Check the pantry');
  await press('Show until');
  expect(screen.getByRole('radio', { name: 'No end date' })).toBeChecked();
  await user.press(screen.getByRole('radio', { name: 'End of start day' }));
  await press('Save task');
  await screen.findByRole('button', { name: 'Edit Check the pantry' });
  await user.press(plannerDateButton('2032-12-31'));
  await screen.findByText('No tasks planned');
  expect(screen.queryByRole('button', { name: 'Edit Check the pantry' })).toBeNull();

  expect(screen).toHavePathnameWithParams('/planner?date=2032-12-31');
  await press('All tasks');
  expect(screen).toHavePathname('/planner/all-tasks');
  expect(screen.getByRole('button', { name: 'Planner' })).toBeSelected();
  expect(screen.getByRole('button', { name: 'Habits' })).not.toBeSelected();
  await testRouter.back('/planner?date=2032-12-31');
  expect(screen).toHavePathnameWithParams('/planner?date=2032-12-31');
  await screen.findByText('No tasks planned');

  await press('All tasks');
  expect(screen).toHavePathname('/planner/all-tasks');
  expect(screen.getByRole('header', { name: 'All tasks' })).toBeOnTheScreen();
  const expired = await screen.findByRole('button', { name: 'Edit Check the pantry' });
  expect(expired).toBeOnTheScreen();
  await user.press(expired);
  await press('Show until');
  expect(screen.getByRole('radio', { name: 'End of start day' })).toBeChecked();
  await user.clear(screen.getByLabelText('Task title'));
  await user.type(screen.getByLabelText('Task title'), 'Check the kitchen cabinets');
  await user.press(screen.getByRole('radio', { name: 'End of start month' }));
  await press('Save task');
  expect(await screen.findByRole('button', { name: 'Edit Check the kitchen cabinets' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Edit Check the pantry' })).toBeNull();

  await press('Back to Planner');
  expect(screen).toHavePathnameWithParams('/planner?date=2032-12-31');
  const resumed = await screen.findByRole('checkbox', { name: 'Complete Check the kitchen cabinets' });
  expect(resumed).not.toBeChecked();
  expect(screen.getAllByRole('checkbox', { name: 'Complete Check the kitchen cabinets' })).toHaveLength(1);
  await user.press(plannerDateButton('2033-01-01'));
  await screen.findByText('No tasks planned');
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
  expect(plannerDateButton('2033-01-02')).toBeSelected();
  await user.press(screen.getByRole('button', { name: 'Next week' }));
  await user.press(plannerDateButton('2033-01-03'));
  expect(screen).toHavePathnameWithParams('/planner?date=2033-01-03');
  await user.press(screen.getByRole('button', { name: 'Go to today' }));
  expect(screen).toHavePathnameWithParams('/planner');
  expect(plannerDateButton('2033-01-02')).toBeSelected();
});

test('skips Monday, completes only Tuesday, and restores the same recurring occurrence', async () => {
  jest.useFakeTimers({ now: new Date(2034, 0, 2, 12) });
  await renderRouter('./src/app', { initialUrl: '/planner' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));

  await press('Add task');
  await user.type(screen.getByLabelText('Task title'), 'Morning walk');
  await user.press(screen.getByRole('radio', { name: 'Selected days' }));
  await user.press(screen.getByRole('checkbox', { name: 'Monday' }));
  await user.press(screen.getByRole('checkbox', { name: 'Tuesday' }));
  await press('Save task');
  await screen.findByRole('checkbox', { name: 'Complete Morning walk' });
  expect(screen.getByText('Mon · Tue')).toBeOnTheScreen();

  await user.press(plannerDateButton('2034-01-03'));
  expect(screen.getAllByRole('checkbox', { name: 'Complete Morning walk' })).toHaveLength(1);
  expect(screen.queryByText('Yesterday')).toBeNull();
  await user.press(screen.getByRole('checkbox', { name: 'Complete Morning walk' }));
  expect(screen.getByRole('button', { name: 'Undo Morning walk' })).toBeOnTheScreen();

  await user.press(plannerDateButton('2034-01-04'));
  await screen.findByText('No tasks planned');
  expect(screen.queryByRole('button', { name: 'Edit Morning walk' })).toBeNull();
  await user.press(plannerDateButton('2034-01-03'));
  await user.press(await screen.findByRole('button', { name: 'Undo Morning walk' }));
  expect(await screen.findByRole('checkbox', { name: 'Complete Morning walk' })).not.toBeChecked();
  await user.press(plannerDateButton('2034-01-02'));
  expect(await screen.findByRole('checkbox', { name: 'Complete Morning walk' })).not.toBeChecked();

  await press('All tasks');
  expect(await screen.findByRole('button', { name: 'Edit Morning walk' })).toBeOnTheScreen();
  expect(screen.getByText(/Mon · Tue/)).toBeOnTheScreen();
});

test('warns that deleting a recurring day row deletes the whole series and its saved check-ins', async () => {
  jest.useFakeTimers({ now: new Date(2034, 0, 16, 12) });
  await renderRouter('./src/app', { initialUrl: '/planner' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));
  const removeTask = jest.mocked(localTasks.remove);
  const removalCount = removeTask.mock.calls.length;

  await press('Add task');
  await user.type(screen.getByLabelText('Task title'), 'Fill the bird feeder');
  await user.press(screen.getByRole('radio', { name: 'Selected days' }));
  await user.press(screen.getByRole('checkbox', { name: 'Monday' }));
  await user.press(screen.getByRole('checkbox', { name: 'Tuesday' }));
  await press('Save task');
  const seriesId = jest.mocked(localTasks.save).mock.calls.at(-1)![0];
  await user.press(await screen.findByRole('checkbox', { name: 'Complete Fill the bird feeder' }));
  expect(screen.getByRole('button', { name: 'Undo Fill the bird feeder' })).toBeOnTheScreen();

  await user.press(plannerDateButton('2034-01-17'));
  await user.press(await screen.findByRole('button', { name: 'Edit Fill the bird feeder' }));
  await user.clear(screen.getByLabelText('Task title'));
  await user.type(screen.getByLabelText('Task title'), 'Refill the bird feeder');
  await user.press(screen.getByRole('checkbox', { name: 'Monday' }));
  await user.press(screen.getByRole('checkbox', { name: 'Tuesday' }));
  await press('Delete series');
  expect(screen.getByRole('header', { name: 'Delete series?' })).toBeOnTheScreen();
  expect(screen.getByText('This deletes the repeating task and all its saved check-ins.')).toBeOnTheScreen();
  await press('Cancel');
  expect(removeTask).toHaveBeenCalledTimes(removalCount);
  expect(screen.getByLabelText('Task title')).toHaveDisplayValue('Refill the bird feeder');
  expect(screen.getByRole('checkbox', { name: 'Monday' })).not.toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'Tuesday' })).not.toBeChecked();

  await press('Delete series');
  await press('Confirm delete series');
  expect(removeTask).toHaveBeenCalledTimes(removalCount + 1);
  expect(removeTask).toHaveBeenLastCalledWith(seriesId);
  expect(screen.queryByRole('button', { name: 'Edit Fill the bird feeder' })).toBeNull();
  await user.press(plannerDateButton('2034-01-16'));
  expect(screen.queryByRole('button', { name: 'Completed · 1' })).toBeNull();
  await press('All tasks');
  expect(screen.queryByRole('button', { name: 'Edit Fill the bird feeder' })).toBeNull();
});

test('adds Office morning and custom checklists, retrying the same payload after a lost acknowledgement', async () => {
  jest.useFakeTimers({ now: new Date(2034, 1, 6, 12) });
  await renderRouter('./src/app', { initialUrl: '/planner' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));

  const persistChecklist = jest.mocked(localTasks.saveChecklist);
  const save = persistChecklist.getMockImplementation()!;
  persistChecklist.mockImplementationOnce(async (id, values) => {
    await save(id, values);
    throw new Error('Lost acknowledgement after commit');
  });

  await press('Checklist preset');
  await press('Office morning');
  expect(screen.getByRole('header', { name: 'Office morning' })).toBeOnTheScreen();
  expect(screen.getByText('Pack laptop')).toBeOnTheScreen();
  expect(screen.getByText('Fill water bottle')).toBeOnTheScreen();
  expect(screen.getByText('Check train times')).toBeOnTheScreen();
  await press('Edit checklist');
  expect(screen.getByLabelText('One task per line')).toHaveDisplayValue('Pack laptop\nFill water bottle\nCheck train times');
  expect(screen.getByRole('checkbox', { name: 'Monday' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'Sunday' })).not.toBeChecked();
  await press('Apply preset');
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save the checklist. Try again.');
  expect(screen.getByLabelText('One task per line').props.editable).toBe(false);
  expect(screen.getByRole('button', { name: 'Choose date' })).toBeDisabled();
  expect(screen.getByRole('checkbox', { name: 'Monday' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Show until' })).toBeDisabled();
  await press('Retry save');
  expect(persistChecklist.mock.calls.at(-1)).toEqual(persistChecklist.mock.calls.at(-2));
  for (const title of ['Pack laptop', 'Fill water bottle', 'Check train times']) {
    expect(await screen.findByRole('checkbox', { name: 'Complete ' + title })).not.toBeChecked();
  }

  await press('Checklist preset');
  await press('Custom checklist');
  await user.type(screen.getByLabelText('One task per line'), 'Water the plants\nPack a snack');
  await press('Apply preset');
  for (const title of ['Water the plants', 'Pack a snack']) {
    expect(await screen.findByRole('checkbox', { name: 'Complete ' + title })).not.toBeChecked();
  }
  await user.press(plannerDateButton('2034-02-07'));
  expect(await screen.findByRole('checkbox', { name: 'Complete Water the plants' })).not.toBeChecked();
  expect(screen.getAllByRole('checkbox', { name: 'Complete Water the plants' })).toHaveLength(1);
});

test('refreshes committed preset rows when discarding a failed acknowledgement in the new-task editor', async () => {
  jest.useFakeTimers({ now: new Date(2034, 1, 6, 12) });
  const alert = jest.spyOn(ReactNative.Alert, 'alert').mockImplementation(() => {});
  await renderRouter('./src/app', { initialUrl: '/planner' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));
  const persistChecklist = jest.mocked(localTasks.saveChecklist);
  const save = persistChecklist.getMockImplementation()!;
  const writes = persistChecklist.mock.calls.length;
  persistChecklist.mockImplementationOnce(async (id, values) => {
    await save(id, values);
    throw new Error('Lost acknowledgement after commit');
  });

  await press('Add task');
  await press('Use checklist preset');
  await press('Office morning');
  await press('Apply preset');
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save the checklist. Try again.');
  await press('Back');
  const discard = alert.mock.lastCall?.[2]?.find((option) => option.text === 'Discard');
  expect(discard).toBeDefined();
  await act(() => discard?.onPress?.());

  expect(await screen.findByRole('checkbox', { name: 'Complete Pack laptop' })).not.toBeChecked();
  expect(screen.getAllByRole('checkbox', { name: 'Complete Pack laptop' })).toHaveLength(1);
  expect(persistChecklist).toHaveBeenCalledTimes(writes + 1);
});

const backupUri = 'file:///cache/DocumentPicker/kengy.json';

test('Backup waits for explicit opt-in and Sync now, then asks before replacing a conflicting version', async () => {
  const configured = jest.mocked(hasCloudConfig);
  configured.mockReturnValue(true);
  const session = {
    endpoint: 'https://sync.example.invalid', owner: 'synthetic-owner',
    pull: jest.fn(async () => []), push: jest.fn(async () => 1), signOut: jest.fn(async () => true),
  };
  const conflict = { section: 'notes' as const, device: '{"notes":[]}', cloud: { revision: 2, payload: '{"notes":[{}]}' } };
  const status = jest.mocked(localPrivateSync.status);
  status.mockResolvedValue({ enabled: false, conflicts: [] });
  jest.mocked(signInPrivateSync).mockResolvedValueOnce(session);
  jest.mocked(localPrivateSync.setEnabled).mockImplementationOnce(async () => {
    status.mockResolvedValue({ enabled: true, conflicts: [] });
  });
  jest.mocked(localPrivateSync.sync).mockImplementationOnce(async () => {
    status.mockResolvedValue({ enabled: true, conflicts: [conflict] });
  });
  let finishResolution!: () => void;
  const pendingResolution = new Promise<void>((resolve) => { finishResolution = resolve; });
  jest.mocked(localPrivateSync.resolve).mockImplementationOnce(async () => {
    await pendingResolution;
    status.mockResolvedValue({ enabled: true, conflicts: [] });
  });
  try {
    await renderRouter('./src/app', { initialUrl: '/backup' });
    const user = userEvent.setup();
    const press = async (name: string) => user.press(screen.getByRole('button', { name }));
    expect(screen.queryByRole('button', { name: 'Sync now' })).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Owner email'), 'owner@example.invalid');
    await fireEvent.changeText(screen.getByLabelText('Owner password'), 'synthetic-test-password');
    await press('Sign in to private sync');
    expect(await screen.findByText('Signed in to the private owner account.')).toBeOnTheScreen();
    expect(localPrivateSync.setEnabled).not.toHaveBeenCalled();
    expect(localPrivateSync.sync).not.toHaveBeenCalled();
    await press('Enable private sync');
    expect(localPrivateSync.setEnabled).toHaveBeenCalledWith(session, true);
    expect(localPrivateSync.sync).not.toHaveBeenCalled();
    await user.press(await screen.findByRole('button', { name: 'Sync now' }));
    expect(localPrivateSync.sync).toHaveBeenCalledWith(session, expect.any(Function), expect.any(Function));
    await user.press(await screen.findByRole('button', { name: 'Review Notes versions' }));
    await press('Keep cloud version');
    expect(localPrivateSync.resolve).not.toHaveBeenCalled();
    await press('Cancel');
    expect(localPrivateSync.resolve).not.toHaveBeenCalled();
    await press('Keep cloud version');
    await press('Confirm version');
    expect(localPrivateSync.resolve).toHaveBeenCalledWith(session, conflict, 'cloud', expect.any(Function), expect.any(Function));
    await fireEvent(screen.getByTestId('private-sync-progress'), 'requestClose');
    expect(screen.getByText('Updating private cloud sync…')).toBeOnTheScreen();
    expect(screen).toHavePathname('/backup');
    await act(async () => finishResolution());
    expect(await screen.findByText('Cloud version saved on this device.')).toBeOnTheScreen();
  } finally {
    await act(async () => finishResolution());
    configured.mockReturnValue(false);
  }
});

test.each(['notes', 'reflections'] as const)('a pending %s cloud update protects the app and an open Reflection draft', async (section) => {
  jest.useFakeTimers({ now: new Date(2027, 0, 1, 12) });
  mockReflectionRows.set('2027-01-01', { mood: 'good', text: null });
  jest.mocked(hasCloudConfig).mockReturnValue(true);
  jest.mocked(signInPrivateSync).mockResolvedValueOnce({
    endpoint: 'https://sync.example.invalid', owner: 'synthetic-owner',
    pull: jest.fn(async () => []), push: jest.fn(async () => 1), signOut: jest.fn(async () => true),
  });
  jest.mocked(localPrivateSync.status).mockResolvedValue({ enabled: true, conflicts: [] });
  let finishPull!: () => void;
  const pendingPull = new Promise<void>((resolve) => { finishPull = resolve; });
  jest.mocked(localPrivateSync.sync).mockImplementationOnce(async (_, onApplied, beforeApply) => {
    await pendingPull;
    beforeApply?.([section]);
    if (section === 'reflections') throw new Error('The open Reflection draft should have blocked replacement.');
    mockNoteRows.set('cloud-note', {
      id: 'cloud-note', text: 'Note from the cloud', folderId: null, dateKey: '2027-01-01', createdAt: Date.now(),
    });
    onApplied([section]);
  });

  try {
    await renderRouter('./src/app', { initialUrl: '/notes' });
    const user = userEvent.setup();
    const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
    const openMore = async (name: string) => { await press('More'); await press(name); };
    expect(await screen.findByText('No notes yet')).toBeOnTheScreen();
    await openMore('Reflection');
    await press('Add reflection');
    await user.type(screen.getByLabelText('Reflection (optional)'), 'Still working on this');
    await openMore('Backup');
    await fireEvent.changeText(screen.getByLabelText('Owner email'), 'owner@example.invalid');
    await fireEvent.changeText(screen.getByLabelText('Owner password'), 'synthetic-test-password');
    await press('Sign in to private sync');
    await press('Sync now');

    expect(screen.getByText('Updating private cloud sync…')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Habits' })).toBeNull();
    if (section === 'notes') {
      await testRouter.navigate('/notes');
      expect(screen.queryByRole('button', { name: 'New note' })).toBeNull();
    }
    await act(async () => finishPull());
    if (section === 'notes') {
      expect(await screen.findByRole('button', { name: 'Open Note from the cloud' })).toBeOnTheScreen();
    } else {
      expect(screen.getByRole('alert')).toHaveTextContent('Finish or discard your open edits before applying the cloud version.');
    }
    await openMore('Reflection');
    expect(screen.getByLabelText('Reflection (optional)')).toHaveDisplayValue('Still working on this');
    await press('Save reflection');
    expect(await screen.findByText('Still working on this')).toBeOnTheScreen();
  } finally {
    await act(async () => finishPull());
    jest.mocked(hasCloudConfig).mockReturnValue(false);
  }
});

test('blocks a Notes sync replacement while choosing a draft folder and invalidates undo after applying cloud Notes', async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 1, 12) });
  const local: Note = { id: 'local-note', text: 'Local outline', folderId: null, dateKey: '2027-01-01', createdAt: Date.now() };
  const cloud: Note = { ...local, text: 'Cloud version' };
  mockNoteRows.set(local.id, local);
  const configured = jest.mocked(hasCloudConfig);
  configured.mockReturnValue(true);
  jest.mocked(signInPrivateSync).mockResolvedValueOnce({
    endpoint: 'https://sync.example.invalid', owner: 'synthetic-owner',
    pull: jest.fn(async () => []), push: jest.fn(async () => 1), signOut: jest.fn(async () => true),
  });
  jest.mocked(localPrivateSync.status).mockResolvedValue({ enabled: true, conflicts: [] });
  const apply: typeof localPrivateSync.sync = async (_, onApplied, beforeApply) => {
    beforeApply?.(['notes']);
    mockNoteRows.set(cloud.id, cloud);
    onApplied(['notes']);
  };
  jest.mocked(localPrivateSync.sync).mockImplementationOnce(apply).mockImplementationOnce(apply);

  try {
    await renderRouter('./src/app', { initialUrl: '/notes' });
    const user = userEvent.setup();
    const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
    const openMore = async (name: string) => { await press('More'); await press(name); };
    await press('New note');
    await user.type(screen.getByLabelText('Note'), 'Unfinished outline');
    await press('Folder: No folder');
    await openMore('Backup');
    await fireEvent.changeText(screen.getByLabelText('Owner email'), 'owner@example.invalid');
    await fireEvent.changeText(screen.getByLabelText('Owner password'), 'synthetic-test-password');
    await press('Sign in to private sync');
    await press('Sync now');
    expect(await screen.findByRole('alert')).toHaveTextContent('Finish or discard your open edits before applying the cloud version.');
    expect(mockNoteRows.get(local.id)).toEqual(local);

    await openMore('Notes');
    expect(screen.getByRole('header', { name: 'Choose folder' })).toBeOnTheScreen();
    await press('Use folder');
    expect(screen.getByLabelText('Note')).toHaveDisplayValue('Unfinished outline');
    await press('Cancel');
    await press('Discard draft');
    await press('Open Local outline');
    await press('Delete note');
    await press('Confirm delete');
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeOnTheScreen();

    await openMore('Backup');
    await press('Sync now');
    expect(await screen.findByText('Cloud sync finished.')).toBeOnTheScreen();
    await openMore('Notes');
    expect(await screen.findByRole('button', { name: 'Open Cloud version' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(mockNoteRows.get(cloud.id)).toEqual(cloud);
  } finally {
    configured.mockReturnValue(false);
  }
});

test('a Habits cloud update preserves the Nutrition estimator and refreshes lifting data', async () => {
  jest.useFakeTimers({ now: new Date(2027, 0, 1, 12) });
  const configured = jest.mocked(hasCloudConfig);
  configured.mockReturnValue(true);
  jest.mocked(signInPrivateSync).mockResolvedValueOnce({
    endpoint: 'https://sync.example.invalid', owner: 'synthetic-owner',
    pull: jest.fn(async () => []), push: jest.fn(async () => 1), signOut: jest.fn(async () => true),
  });
  jest.mocked(localPrivateSync.status).mockResolvedValue({ enabled: true, conflicts: [] });
  jest.mocked(localPrivateSync.sync).mockImplementationOnce(async (_, onApplied, beforeApply) => {
    beforeApply?.(['habits']);
    mockSavedCheckIns = new Map([['2027-01-01', new Set(['lifting'])]]);
    onApplied(['habits']);
  });

  try {
    await renderRouter('./src/app', { initialUrl: '/nutrition' });
    const user = userEvent.setup();
    const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
    const enter = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);
    expect(screen.queryByText('Lifting logged in Habits')).toBeNull();
    await press('Targets');
    await press('Estimate maintenance');
    await enter('Age (years)', '37');
    await enter('Height (cm)', '172');
    await user.press(screen.getByRole('radio', { name: 'Female' }));

    await press('More');
    await press('Backup');
    await enter('Owner email', 'owner@example.invalid');
    await enter('Owner password', 'synthetic-test-password');
    await press('Sign in to private sync');
    await press('Sync now');
    expect(await screen.findByText('Cloud sync finished.')).toBeOnTheScreen();
    await press('Nutrition');

    expect(screen.getByLabelText('Age (years)')).toHaveDisplayValue('37');
    expect(screen.getByLabelText('Height (cm)')).toHaveDisplayValue('172');
    expect(screen.getByRole('radio', { name: 'Female' })).toBeChecked();
    await press('Cancel');
    await press('Cancel');
    expect(await screen.findByText('Lifting logged in Habits')).toBeOnTheScreen();
  } finally {
    configured.mockReturnValue(false);
  }
});

function pickBackupOnce(json: string) {
  jest.mocked(getDocumentAsync).mockResolvedValueOnce({
    canceled: false,
    assets: [{ uri: backupUri, name: 'kengy.json', lastModified: Date.now() }],
  });
  mockReadBackupFile.mockResolvedValueOnce(json);
}

test('exports the JSON through the share sheet and removes the temporary file when it closes', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 30, 12) });
  const json = JSON.stringify({ version: 1, habits: {}, planner: {} });
  jest.mocked(exportLocalBackup).mockResolvedValueOnce(json);
  jest.mocked(shareAsync).mockResolvedValueOnce(undefined);
  await renderRouter('./src/app');
  const user = userEvent.setup();

  await user.press(screen.getByRole('button', { name: 'More' }));
  await user.press(screen.getByRole('button', { name: 'Backup' }));
  expect(screen).toHavePathname('/backup');
  expect(screen.getByText(/Choose Save to Files/)).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Export backup' }));

  const file = jest.mocked(File).mock.results.at(-1)!.value;
  expect(file.create).toHaveBeenCalledTimes(1);
  expect(file.write).toHaveBeenCalledWith(json);
  expect(shareAsync).toHaveBeenCalledWith(expect.stringMatching(/^file:\/\/\/cache\/Kengy-backup-.+\.json$/), {
    mimeType: 'application/json', UTI: 'public.json',
  });
  expect(file.delete).toHaveBeenCalledTimes(1);
  expect(file.delete.mock.invocationCallOrder[0]).toBeGreaterThan(jest.mocked(shareAsync).mock.invocationCallOrder.at(-1)!);
  expect(screen.getByRole('button', { name: 'Export backup' })).toBeEnabled();
  expect(screen.queryByText(/Backup saved/)).toBeNull();
});

test('does not open the share sheet if writing the JSON fails', async () => {
  const json = JSON.stringify({ version: 1, habits: {}, planner: {} });
  jest.mocked(exportLocalBackup).mockResolvedValueOnce(json);
  jest.mocked(shareAsync).mockClear();
  mockWriteBackupFile.mockRejectedValueOnce(new Error('Write failed'));
  await renderRouter('./src/app', { initialUrl: '/backup' });
  const user = userEvent.setup();

  await user.press(screen.getByRole('button', { name: 'Export backup' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not export the backup. Try again.');
  expect(shareAsync).not.toHaveBeenCalled();
  expect(jest.mocked(File).mock.results.at(-1)!.value.delete).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Export backup' })).toBeEnabled();
});

test('leaves data and mounted Habits alone after picker cancellation, malformed JSON, and an occupied restore', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 30, 12) });
  await renderRouter('./src/app');
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));
  const loads = jest.mocked(localCheckIns.load).mock.calls.length;
  const restore = jest.mocked(restoreLocalBackup);
  restore.mockClear();

  await press('Review week');
  await press('More');
  await press('Backup');
  jest.mocked(getDocumentAsync).mockResolvedValueOnce({ canceled: true, assets: null });
  jest.mocked(File).mockClear();
  await press('Restore backup');
  expect(screen.getByText('Restore canceled.')).toBeOnTheScreen();
  expect(getDocumentAsync).toHaveBeenCalledWith({ copyToCacheDirectory: true });
  expect(File).not.toHaveBeenCalled();
  expect(restore).not.toHaveBeenCalled();

  pickBackupOnce('not json');
  await press('Restore backup');
  expect(File).toHaveBeenCalledWith(backupUri);
  expect(jest.mocked(File).mock.results.at(-1)!.value.delete).toHaveBeenCalledTimes(1);
  expect(restore).toHaveBeenCalledWith('not json');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Choose a JSON file exported from Kengy\./);

  const json = JSON.stringify({ version: 1, habits: {}, planner: {} });
  pickBackupOnce(json);
  restore.mockRejectedValueOnce(new RestoreRequiresCleanInstallationError());
  await press('Restore backup');
  expect(restore).toHaveBeenLastCalledWith(json);
  expect(await screen.findByRole('alert')).toHaveTextContent(/This installation already has data\./);
  expect(screen.queryByText(/Backup restored/)).toBeNull();
  await press('Habits');
  expect(screen.getByRole('header', { name: 'Weekly review' })).toBeOnTheScreen();
  expect(localCheckIns.load).toHaveBeenCalledTimes(loads);
});

test.each(appThemes)('reloads every mounted core screen after restoring a backup in $name', async ({ scheme, palette }) => {
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(scheme);
  jest.useFakeTimers({ now: new Date(2026, 11, 30, 12) });
  await renderRouter('./src/app');
  const user = userEvent.setup();
  const press = async (name: string) => user.press(screen.getByRole('button', { name }));

  expect(await screen.findByRole('checkbox', { name: /^Stretch,/ })).toBeOnTheScreen();
  expect(screen.queryByRole('checkbox', { name: /^Draw,/ })).toBeNull();
  await press('Money');
  expect(await screen.findByText('No transactions')).toBeOnTheScreen();
  await press('Overview');
  expect(await screen.findByText('No monthly limit set')).toBeOnTheScreen();
  await press('Nutrition');
  expect(await screen.findByText('No food logged')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Rest' })).toBeChecked();
  await press('More');
  await press('Notes');
  expect(await screen.findByText('No notes yet')).toBeOnTheScreen();
  await press('More');
  await press('Reflection');
  expect(await screen.findByRole('radio', { name: 'Good' })).not.toBeChecked();
  await press('Planner');
  await user.press(plannerDateButton('2026-12-31'));
  expect(await screen.findByText('No tasks planned')).toBeOnTheScreen();
  await press('All tasks');
  expect(screen).toHavePathname('/planner/all-tasks');
  expect(await screen.findByText('No tasks yet')).toBeOnTheScreen();

  const json = JSON.stringify({ version: 9, habits: {}, planner: {}, notes: {}, nutrition: {}, money: {}, reflections: [] });
  pickBackupOnce(json);
  jest.mocked(restoreLocalBackup).mockImplementationOnce(async () => {
    mockSavedCheckIns = new Map([['2026-12-30', new Set(['draw', 'lifting'])]]);
    jest.mocked(localCheckIns.load).mockResolvedValueOnce({
      habits: [...presetHabits, { id: 'draw', label: 'Draw', archived: false, schedule: [{ from: '2026-12-28', weekdayMask: 127 }] }],
      checkIns: mockSavedCheckIns,
    });
    await localTasks.save('restored-task', { title: 'Pack sketchbook', dateKey: '2026-12-31', visibility: 'always', weekdayMask: 0 }, true);
    await localAppointments.save('restored-event', { title: 'Drawing class', dateKey: '2026-12-31', time: '15:00' }, true);
    await localNotes.createFolder('restored-folder', 'Sketching');
    await localNotes.create({ id: 'restored-note', text: 'Ink study', dateKey: '2026-12-30', createdAt: 1798632000000, folderId: 'restored-folder' });
    await localNutrition.log('restored-meal', '2026-12-30', { name: 'Training lunch', nutrients: [450, 35, 50, 12] }, true);
    await localNutrition.saveTargets({ rest: [1900, 115, 220, 60], weights: [2200, 145, 250, 70], cardio: [2100, 130, 240, 65] });
    await localNutrition.saveDayMode('2026-12-30', 'weights');
    await localMoney.add({ id: 'restored-money', kind: 'expense', category: 'Stationery', dateKey: '2026-12-30', satang: 9950 });
    await localMoney.setMonthlyLimit('2026-12', 25000);
    await localReflection.saveMood('2026-12-30', 'good');
    await localReflection.saveText('2026-12-30', 'Restored evening reflection');
  });
  await press('More');
  await press('Backup');
  expect(screen.getByRole('header', { name: 'Backup' })).toHaveStyle({ color: palette.text });
  await press('Restore backup');
  expect(restoreLocalBackup).toHaveBeenLastCalledWith(json);
  expect(await screen.findByText('Backup restored. Your data is ready in Kengy.')).toBeOnTheScreen();
  expect(screen).toHavePathname('/backup');

  await press('Habits');
  expect(await screen.findByRole('checkbox', { name: /^Draw,.*Done$/ })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: /Draw,.*Done/ })).toBeChecked();
  await press('Planner');
  expect(screen).toHavePathname('/planner/all-tasks');
  expect(await screen.findByRole('button', { name: 'Edit Pack sketchbook' })).toBeOnTheScreen();
  await press('Back to Planner');
  expect(screen).toHavePathnameWithParams('/planner?date=2026-12-31');
  expect(await screen.findByRole('checkbox', { name: 'Complete Pack sketchbook' })).toBeOnTheScreen();
  expect(await screen.findByRole('button', { name: '15:00 Drawing class' })).toBeOnTheScreen();
  await press('More');
  await press('Notes');
  expect(await screen.findByRole('button', { name: 'Open Ink study' })).toBeOnTheScreen();
  await press('Folders');
  await press('Sketching');
  expect(screen.getByRole('button', { name: 'Open Ink study' })).toBeOnTheScreen();
  await press('More');
  await press('Reflection');
  expect(await screen.findByText('Restored evening reflection')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Good' })).toBeChecked();
  await press('Money');
  expect(await within(screen.getByLabelText('Period totals')).findByText('−฿99.5')).toBeOnTheScreen();
  expect(await screen.findByText('฿150.5 remaining')).toBeOnTheScreen();
  await press('Categories');
  expect(screen.getByRole('button', { name: 'Stationery, ฿99.5' })).toBeOnTheScreen();
  await press('Nutrition');
  expect(await screen.findByRole('button', { name: 'Meal details, Training lunch' })).toBeOnTheScreen();
  expect(screen.getByText('Lifting logged in Habits')).toBeOnTheScreen();
  expect(screen.getByRole('radio', { name: 'Weights' })).toBeChecked();
  expect(screen.getByText('of 145 g')).toBeOnTheScreen();
  await press('Add food');
  expect(await screen.findByRole('button', { name: 'Add Training lunch' })).toBeOnTheScreen();
});
test('reviews a Thai recipe, changes rice weight and logs once without creating a favorite', async () => {
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = async (name: string) => user.press(await screen.findByRole('button', { name }));
  await press('Add food');
  await fireEvent.changeText(screen.getByLabelText('Search foods'), 'กระเพราหมู');
  await press('ข้าวกะเพราหมูสับ, Pork basil rice');
  await press('Adjust ข้าวสวย, 150 g');
  await fireEvent.changeText(screen.getByLabelText('Ingredient grams'), '0');
  await press('Update weight');
  expect(screen.getByRole('alert')).toHaveTextContent(/greater than zero/);
  await fireEvent.changeText(screen.getByLabelText('Ingredient grams'), '120');
  await press('Update weight');
  expect(mockMealRows.size).toBe(0);
  await press('Log once');
  expect([...mockMealRows.values()][0].parts?.[0].grams).toBe(120);
  expect(mockMealFavorites.size).toBe(0);
});

test('Thai ingredient search preserves the recipe and scales each portion once', async () => {
  const log = jest.mocked(localNutrition.log);
  log.mockClear();
  await renderRouter('./src/app', { initialUrl: '/nutrition' });
  const user = userEvent.setup();
  const press = async (name: string | RegExp) => user.press(await screen.findByRole('button', { name }));
  await press('Add food');
  await press('My recipes');
  await press('Build from ingredients');
  await fireEvent.changeText(screen.getByLabelText('Recipe name'), 'Keng smoothie');
  for (const [query, grams] of [['เนยถั่ว', '50'], ['Frozen strawberries', '100']]) {
    await press('Search ingredients');
    await fireEvent.changeText(screen.getByLabelText('Find Thai food'), query);
    await press(new RegExp(query));
    await fireEvent.changeText(screen.getByLabelText('Portion (g)'), grams);
    await press('Add to recipe');
  }
  await press('Search ingredients');
  await press('Cancel');
  expect(screen.getByLabelText('Recipe name')).toHaveDisplayValue('Keng smoothie');
  expect(screen.getByText('Total 334 kcal')).toBeOnTheScreen();
  expect(log).not.toHaveBeenCalled();
  await press('Save favorite and log');
  expect(log).toHaveBeenCalledTimes(1);
});
