import { localDateKey } from '../dates/local-date.ts';
import { allWeekdays, presetHabits } from '../features/habits/checkIns.ts';
import { habitNameKey, habitNameLimit } from '../features/habits/habitChanges.ts';
import { liftingId } from '../features/habits/lifting.ts';
import { isQuantityAmount, isQuantityEntry, isQuantityUnit } from '../features/habits/quantity.ts';
import { isMoneyMonth } from '../features/money/money-period.ts';
import { isTransactionKind, isValidSatang, moneyCategoryLimit, moneyNameLimit, normalizeMoneyCategory, type Transaction } from '../features/money/transaction.ts';
import { normalizeFolderName } from '../features/notes/note.ts';
import { isFoodSource } from '../features/nutrition/food-source.ts';
import { recipeNutrients, type Ingredient, type Meal, type Nutrients, type RecipePart } from '../features/nutrition/meal.ts';
import {
  isNutritionMode, isNutritionTargets, legacyBaseline,
  type LegacyNutritionTargets, type NutritionMode, type NutritionTargets, type TargetBaseline,
} from '../features/nutrition/targets.ts';
import { appointmentTimePattern, appointmentTitleLimit } from '../features/planner/appointment.ts';
import { taskTitleLimit, taskVisibilityLabels, type TaskVisibility } from '../features/planner/task.ts';
import { isMood } from '../features/reflection/mood.ts';
import { reflectionTextLimit, type Reflection } from '../features/reflection/reflection.ts';
import type { PlannerDatabase } from './planner-database.ts';
import { syncSections, type LocalSnapshot, type SyncSection, type SyncState, type SyncStore } from './private-sync.ts';

export type BackupV1 = {
  version: 1;
  habits: {
    habits: { id: string; label: string; name_key: string; archived: number }[];
    schedules: { habit_id: string; effective_from: string; weekday_mask: number }[];
    checkIns: { date_key: string; habit_id: string }[];
  };
  planner: {
    tasks: {
      id: string;
      title: string;
      date_key: string;
      completed: number;
      completed_on: string | null;
      visibility: TaskVisibility;
      weekday_mask: number;
    }[];
    taskOccurrences: { task_id: string; date_key: string }[];
    appointments: { id: string; title: string; date_key: string; time: string; end_time?: string }[];
  };
};

type BackupV2 = Omit<BackupV1, 'version'> & {
  version: 2;
  notes: {
    folders: { id: string; name: string; name_key: string }[];
    notes: { id: string; text: string; date_key: string; created_at: number; folder_id: string | null }[];
  };
};

type LegacyNutritionBackup = {
  logs: { id: string; date_key: string; meal: Meal }[];
  favorites: { id: string; meal: Meal }[];
  ingredients: { id: string; ingredient: Ingredient }[];
  plans: { id: string; date_key: string }[];
  targets: LegacyNutritionTargets | null;
};

type NutritionBackup = Omit<LegacyNutritionBackup, 'targets'> & {
  targets: NutritionTargets | null;
  baseline: TargetBaseline;
  dayModes: { date_key: string; mode: NutritionMode }[];
};

type BackupV3 = Omit<BackupV2, 'version'> & { version: 3; nutrition: LegacyNutritionBackup };
const emptyNutrition: LegacyNutritionBackup = { logs: [], favorites: [], ingredients: [], plans: [], targets: null };
type LegacyMoneyBackup = { entries: (Omit<Transaction, 'dateKey' | 'name'> & { date_key: string })[] };
type BudgetBackup = LegacyMoneyBackup & { monthlyLimits: { month_key: string; satang: number }[] };
type MoneyBackup = Omit<BudgetBackup, 'entries'> & { entries: (Omit<Transaction, 'dateKey'> & { date_key: string })[] };
type BackupV4 = Omit<BackupV3, 'version'> & { version: 4; money: LegacyMoneyBackup };
const emptyMoney: MoneyBackup = { entries: [], monthlyLimits: [] };
type QuantityBackup = {
  settings: { habit_id: string; unit: string; increment: number }[];
  targets: { habit_id: string; effective_from: string; target: number }[];
  entries: { habit_id: string; date_key: string; amount: number; previous_amount: number | null; revision: string }[];
};
export type HabitBackup = Pick<BackupV1, 'habits'> & { habitQuantities: QuantityBackup };
type BackupV5 = Omit<BackupV4, 'version'> & HabitBackup & { version: 5 };
type BackupV6 = Omit<BackupV5, 'version' | 'nutrition'> & { version: 6; nutrition: NutritionBackup };
type BackupV7 = Omit<BackupV6, 'version' | 'money'> & { version: 7; money: BudgetBackup };
type BackupV8 = Omit<BackupV7, 'version' | 'money'> & { version: 8; money: MoneyBackup };
type BackupV9 = Omit<BackupV8, 'version'> & { version: 9; reflections: (Reflection & { date_key: string })[] };
const emptyQuantities: QuantityBackup = { settings: [], targets: [], entries: [] };

type SnapshotDatabase = Pick<PlannerDatabase, 'getAllAsync'>;

export async function readHabitBackup(db: SnapshotDatabase, version = 3): Promise<HabitBackup> {
  // A single statement reads all tables from the same SQLite snapshot.
  type Row = { habits: string; schedules: string; checkIns: string; settings?: string; targets?: string; entries?: string };
  const [row] = await db.getAllAsync<Row>(`
    SELECT
      (SELECT json_group_array(json_object(
        'id', id, 'label', label, 'name_key', name_key, 'archived', ${version >= 2 ? 'archived' : '0'}
      ) ORDER BY rowid) FROM habits) AS habits,
      (SELECT json_group_array(json_object(
        'habit_id', habit_id, 'effective_from', effective_from, 'weekday_mask', weekday_mask
      ) ORDER BY habit_id, effective_from) FROM habit_schedules) AS schedules,
      (SELECT json_group_array(json_object(
        'date_key', date_key, 'habit_id', habit_id
      ) ORDER BY date_key, habit_id) FROM habit_check_ins) AS checkIns
      ${version >= 3 ? `,
        (SELECT json_group_array(json_object(
          'habit_id', id, 'unit', quantity_unit, 'increment', quantity_increment
        ) ORDER BY id) FROM habits WHERE quantity_unit IS NOT NULL) AS settings,
        (SELECT json_group_array(json_object(
          'habit_id', habit_id, 'effective_from', effective_from, 'target', target
        ) ORDER BY habit_id, effective_from) FROM habit_schedules WHERE target IS NOT NULL) AS targets,
        (SELECT json_group_array(json_object(
          'habit_id', habit_id, 'date_key', date_key, 'amount', amount, 'previous_amount', previous_amount, 'revision', revision
        ) ORDER BY date_key, habit_id) FROM habit_quantity_entries) AS entries` : ''}
  `);
  return {
    habits: { habits: JSON.parse(row.habits), schedules: JSON.parse(row.schedules), checkIns: JSON.parse(row.checkIns) },
    habitQuantities: row.settings && row.targets && row.entries
      ? { settings: JSON.parse(row.settings), targets: JSON.parse(row.targets), entries: JSON.parse(row.entries) }
      : emptyQuantities,
  };
}

async function readPlannerBackup(db: SnapshotDatabase, schema: 'main' | 'restore_planner' = 'main'): Promise<Pick<BackupV9, 'planner' | 'notes' | 'nutrition' | 'money' | 'reflections'>> {
  const [row] = await db.getAllAsync<{
    tasks: string; taskOccurrences: string; appointments: string; folders: string; notes: string; nutrition: string;
    moneyEntries: string; monthlyLimits: string; reflections: string;
  }>(`
    SELECT
      (SELECT json_group_array(json_object(
        'id', id, 'title', title, 'date_key', date_key, 'completed', completed,
        'completed_on', completed_on, 'visibility', visibility, 'weekday_mask', weekday_mask
      ) ORDER BY rowid) FROM ${schema}.planner_tasks) AS tasks,
      (SELECT json_group_array(json_object(
        'task_id', task_id, 'date_key', date_key
      ) ORDER BY task_id, date_key) FROM ${schema}.planner_task_occurrences) AS taskOccurrences,
      (SELECT json_group_array(json(CASE WHEN end_time IS NULL THEN
        json_object('id', id, 'title', title, 'date_key', date_key, 'time', time)
      ELSE
        json_object('id', id, 'title', title, 'date_key', date_key, 'time', time, 'end_time', end_time)
      END) ORDER BY id) FROM ${schema}.planner_appointments) AS appointments,
      (SELECT json_group_array(json_object(
        'id', id, 'name', name, 'name_key', name_key
      ) ORDER BY id) FROM ${schema}.note_folders) AS folders,
      (SELECT json_group_array(json_object(
        'id', id, 'text', text, 'date_key', date_key, 'created_at', created_at, 'folder_id', folder_id
      ) ORDER BY id) FROM ${schema}.notes) AS notes,
      json_object(
        'logs', (SELECT json_group_array(json_object('id', id, 'date_key', date_key, 'meal', json(meal)) ORDER BY rowid) FROM ${schema}.meal_logs),
        'favorites', (SELECT json_group_array(json_object('id', id, 'meal', json(meal)) ORDER BY id) FROM ${schema}.meal_favorites),
        'ingredients', (SELECT json_group_array(json_object('id', id, 'ingredient', json(ingredient)) ORDER BY id) FROM ${schema}.food_ingredients),
        'plans', (SELECT json_group_array(json_object('id', id, 'date_key', date_key) ORDER BY date_key) FROM ${schema}.lifting_plans),
        'targets', json((SELECT targets FROM ${schema}.nutrition_targets WHERE id = 1)),
        'baseline', json((SELECT baseline FROM ${schema}.nutrition_target_baseline WHERE id = 1)),
        'dayModes', (SELECT json_group_array(json_object('date_key', date_key, 'mode', mode) ORDER BY date_key) FROM ${schema}.nutrition_day_modes)
      ) AS nutrition,
      (SELECT json_group_array(json_patch(json_object(
        'id', id, 'date_key', date_key, 'category', category, 'satang', satang, 'kind', kind
      ), json_object('name', name)) ORDER BY rowid) FROM ${schema}.money_entries) AS moneyEntries,
      (SELECT json_group_array(json_object('month_key', month_key, 'satang', satang) ORDER BY month_key)
        FROM ${schema}.money_monthly_limits) AS monthlyLimits,
      (SELECT json_group_array(json_object('date_key', date_key, 'mood', mood, 'text', text) ORDER BY date_key)
        FROM ${schema}.daily_reflections) AS reflections
  `);
  const nutrition: Omit<NutritionBackup, 'targets'> & { targets: LegacyNutritionTargets | NutritionTargets | null } = JSON.parse(row.nutrition);
  const { targets } = nutrition;
  return {
    planner: {
      tasks: JSON.parse(row.tasks),
      taskOccurrences: JSON.parse(row.taskOccurrences),
      appointments: JSON.parse(row.appointments),
    },
    notes: { folders: JSON.parse(row.folders), notes: JSON.parse(row.notes) },
    nutrition: { ...nutrition, targets: targets && !('weights' in targets) ? nutrition.baseline.defaults : targets },
    money: { entries: JSON.parse(row.moneyEntries), monthlyLimits: JSON.parse(row.monthlyLimits) },
    reflections: JSON.parse(row.reflections),
  };
}

type RestoreDatabase = Pick<PlannerDatabase, 'execAsync' | 'getAllAsync'> & {
  runAsync: (sql: string, ...params: string[]) => Promise<unknown>;
};

type PlannerSource = {
  prepareDatabase: (beforeInitialize?: (db: SnapshotDatabase) => Promise<void>) => Promise<SnapshotDatabase>;
};

export async function exportBackup(
  habits: { readBackup: () => Promise<HabitBackup> },
  tasks: { prepareDatabase: () => Promise<SnapshotDatabase> },
  appointments: { prepareDatabase: () => Promise<SnapshotDatabase> },
  notes: { prepareDatabase: () => Promise<SnapshotDatabase> },
  nutrition: { prepareDatabase: () => Promise<SnapshotDatabase>; prepareTargets: () => Promise<void> },
  money: { prepareDatabase: () => Promise<SnapshotDatabase> },
  reflections: { prepareDatabase: () => Promise<SnapshotDatabase> },
): Promise<string> {
  const habitSnapshot = await habits.readBackup();
  const plannerDb = await tasks.prepareDatabase();
  await appointments.prepareDatabase();
  const notesDb = await notes.prepareDatabase();
  if (notesDb !== plannerDb && await databasePath(notesDb) !== await databasePath(plannerDb)) {
    throw new Error('Notes and Planner must share a database.');
  }
  const nutritionDb = await nutrition.prepareDatabase();
  if (nutritionDb !== plannerDb && await databasePath(nutritionDb) !== await databasePath(plannerDb)) {
    throw new Error('Nutrition and Planner must share a database.');
  }
  const moneyDb = await money.prepareDatabase();
  if (moneyDb !== plannerDb && await databasePath(moneyDb) !== await databasePath(plannerDb)) {
    throw new Error('Money and Planner must share a database.');
  }
  const reflectionDb = await reflections.prepareDatabase();
  if (reflectionDb !== plannerDb && await databasePath(reflectionDb) !== await databasePath(plannerDb)) {
    throw new Error('Reflection and Planner must share a database.');
  }
  await nutrition.prepareTargets();
  const plannerSnapshot = await readPlannerBackup(plannerDb);
  const backup = { version: plannerHasEnds(plannerSnapshot.planner) ? 10 : 9, ...habitSnapshot, ...plannerSnapshot };
  return JSON.stringify(backup);
}

export class InvalidBackupError extends Error {}

export class RestoreRequiresCleanInstallationError extends Error {
  constructor() {
    super('Restore requires a clean installation.');
  }
}

function requireBackup(condition: unknown, field: string): asserts condition {
  if (!condition) throw new InvalidBackupError(`Invalid backup (${field}).`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  // Stored calendar dates remain valid when restored in a different time zone.
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isSavedText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit;
}

function backupRows(value: unknown, table: string) {
  requireBackup(Array.isArray(value) && value.every(isRecord), table);
  return value as Record<string, unknown>[];
}

function addKey(keys: Set<string>, table: string, ...fields: string[]) {
  const key = JSON.stringify(fields);
  requireBackup(!keys.has(key), `${table} duplicate key`);
  keys.add(key);
}

function isSavedFolderName(name: unknown, nameKey: unknown) {
  if (typeof name !== 'string') return false;
  try {
    const normalized = normalizeFolderName(name);
    return normalized.name === name && normalized.nameKey === nameKey;
  } catch {
    return false;
  }
}

function isNutrients(value: unknown, positive: boolean): value is Nutrients {
  return Array.isArray(value) && value.length === 4 && value.every((amount) =>
    typeof amount === 'number' && Number.isFinite(amount) && (positive ? amount > 0 : amount >= 0));
}

function isMealFields(value: unknown): value is Record<string, unknown> & Pick<Meal, 'name' | 'nutrients'> {
  return isRecord(value) && isId(value.name) && value.name === value.name.trim()
    && value.name.length <= 64 && isNutrients(value.nutrients, false);
}

function isPositiveNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isIngredientFields(value: unknown): value is Record<string, unknown> & Ingredient {
  return isMealFields(value) && !Object.hasOwn(value, 'parts') && !Object.hasOwn(value, 'source') && isPositiveNumber(value.referenceGrams);
}

function isSavedMeal(value: unknown): value is Meal {
  if (!isMealFields(value)) return false;
  if (Object.hasOwn(value, 'source') && (Object.hasOwn(value, 'parts') || !isFoodSource(value.source))) return false;
  if (!Object.hasOwn(value, 'parts')) return true;
  const parts = value.parts;
  if (!Array.isArray(parts) || parts.length === 0 || !parts.every((part) => isIngredientFields(part) && isPositiveNumber(part.grams))) return false;
  try {
    return recipeNutrients(parts as RecipePart[]).every((amount, index) => amount === value.nutrients[index]);
  } catch {
    return false;
  }
}

function isLegacyNutritionTargets(value: unknown): value is LegacyNutritionTargets {
  return isRecord(value) && isNutrients(value.rest, true) && isNutrients(value.workout, true);
}

function nutritionData(value: unknown, legacyLifted: string[] | null): NutritionBackup {
  requireBackup(isRecord(value), 'nutrition section');
  const logIds = new Set<string>();
  const favoriteIds = new Set<string>();
  const favoriteNames = new Set<string>();
  const ingredientIds = new Set<string>();
  const ingredientNames = new Set<string>();
  const planIds = new Set<string>();
  const planDates = new Set<string>();
  for (const { id, date_key, meal } of backupRows(value.logs, 'meal logs')) {
    requireBackup(isId(id) && isDate(date_key) && isSavedMeal(meal), 'meal log');
    addKey(logIds, 'meal log', id);
  }
  for (const { id, meal } of backupRows(value.favorites, 'meal favorites')) {
    requireBackup(isId(id) && isSavedMeal(meal), 'meal favorite');
    addKey(favoriteIds, 'meal favorite', id);
    addKey(favoriteNames, 'meal favorite name', meal.name.normalize('NFC').toLowerCase());
  }
  for (const { id, ingredient } of backupRows(value.ingredients, 'ingredients')) {
    requireBackup(isId(id) && isIngredientFields(ingredient), 'ingredient');
    addKey(ingredientIds, 'ingredient', id);
    addKey(ingredientNames, 'ingredient name', ingredient.name.normalize('NFC').toLowerCase());
  }
  for (const { id, date_key } of backupRows(value.plans, 'lifting plans')) {
    requireBackup(isId(id) && isDate(date_key), 'lifting plan');
    addKey(planIds, 'lifting plan', id);
    addKey(planDates, 'lifting plan date', date_key);
  }
  if (legacyLifted) {
    requireBackup(!Object.hasOwn(value, 'baseline') && !Object.hasOwn(value, 'dayModes'), 'legacy nutrition planning');
    requireBackup(value.targets === null || isLegacyNutritionTargets(value.targets), 'nutrition targets');
    const baseline = legacyBaseline(localDateKey(new Date()), value.targets, legacyLifted);
    return { ...(value as LegacyNutritionBackup), targets: value.targets ? baseline.defaults : null, baseline, dayModes: [] };
  }

  requireBackup(value.targets === null || isNutritionTargets(value.targets), 'nutrition targets');
  const { baseline } = value;
  requireBackup(isRecord(baseline) && isNutritionTargets(baseline.defaults), 'nutrition baseline');
  if (baseline.legacy !== null) {
    const { legacy } = baseline;
    requireBackup(isRecord(legacy) && isDate(legacy.before) && isLegacyNutritionTargets(legacy.targets) && Array.isArray(legacy.lifted), 'legacy nutrition targets');
    const liftedDates = new Set<string>();
    for (const date of legacy.lifted) {
      requireBackup(isDate(date) && date < legacy.before, 'legacy lifting date');
      addKey(liftedDates, 'legacy lifting date', date);
    }
  }
  const modeDates = new Set<string>();
  for (const { date_key, mode } of backupRows(value.dayModes, 'nutrition mode selections')) {
    requireBackup(isDate(date_key) && isNutritionMode(mode), 'nutrition mode selection');
    addKey(modeDates, 'nutrition mode date', date_key);
  }
  return value as NutritionBackup;
}

function moneyData(value: unknown, version: number): MoneyBackup {
  requireBackup(isRecord(value), 'money section');
  const ids = new Set<string>();
  for (const { id, date_key, category, satang, kind, name } of backupRows(value.entries, 'money entries')) {
    requireBackup(isId(id) && isDate(date_key) && isId(category) && category.length <= moneyCategoryLimit
      && category === normalizeMoneyCategory(category) && isValidSatang(satang) && isTransactionKind(kind), 'money entry');
    requireBackup(name === undefined || (version >= 8 && kind === 'expense' && isId(name)
      && name.length <= moneyNameLimit && name === normalizeMoneyCategory(name)), 'money expense name');
    addKey(ids, 'money entry', id);
  }
  if (version < 7) {
    requireBackup(!Object.hasOwn(value, 'monthlyLimits'), 'legacy money monthly limits');
    return { entries: value.entries as LegacyMoneyBackup['entries'], monthlyLimits: [] };
  }
  const months = new Set<string>();
  for (const { month_key, satang } of backupRows(value.monthlyLimits, 'money monthly limits')) {
    requireBackup(isMoneyMonth(month_key) && isValidSatang(satang), 'money monthly limit');
    addKey(months, 'money monthly limit', month_key);
  }
  return value as MoneyBackup;
}

function quantityData(value: unknown, habits: BackupV1['habits'], habitIds: Set<string>, scheduleKeys: Set<string>): QuantityBackup {
  requireBackup(isRecord(value), 'habit quantities');
  const quantityIds = new Set<string>();
  for (const { habit_id, unit, increment } of backupRows(value.settings, 'habit quantity settings')) {
    requireBackup(isId(habit_id) && habitIds.has(habit_id) && !quantityIds.has(habit_id)
      && isQuantityUnit(unit) && unit === unit.trim() && isQuantityAmount(increment), 'habit quantity setting');
    quantityIds.add(habit_id);
  }
  const targetKeys = new Set<string>();
  for (const { habit_id, effective_from, target } of backupRows(value.targets, 'habit targets')) {
    requireBackup(isId(habit_id) && quantityIds.has(habit_id) && typeof effective_from === 'string'
      && scheduleKeys.has(JSON.stringify([habit_id, effective_from])) && isQuantityAmount(target), 'habit target');
    addKey(targetKeys, 'habit target', habit_id, effective_from);
  }
  for (const { habit_id, effective_from } of habits.schedules) {
    if (quantityIds.has(habit_id)) {
      requireBackup(targetKeys.has(JSON.stringify([habit_id, effective_from])), 'quantity habit missing target');
    }
  }
  requireBackup(!habits.checkIns.some(({ habit_id }) => quantityIds.has(habit_id)), 'quantity habit checkbox history');

  const entryKeys = new Set<string>();
  for (const { habit_id, date_key, amount, previous_amount, revision } of backupRows(value.entries, 'habit quantity entries')) {
    requireBackup(isId(habit_id) && quantityIds.has(habit_id) && isDate(date_key)
      && isQuantityEntry({ amount, previousAmount: previous_amount, revision }), 'habit quantity entry');
    addKey(entryKeys, 'habit quantity entry', date_key, habit_id);
  }
  return value as QuantityBackup;
}

function reflectionData(value: unknown): BackupV9['reflections'] {
  const dates = new Set<string>();
  return backupRows(value, 'reflections').map(({ date_key, mood, text }) => {
    requireBackup(isDate(date_key) && isMood(mood)
      && (text === null || (isSavedText(text, reflectionTextLimit) && text.length > 0 && text === text.trim())), 'reflection');
    addKey(dates, 'reflection date', date_key);
    return { date_key, mood, text };
  });
}

function parseBackup(json: string): BackupV9 {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new InvalidBackupError('Invalid backup JSON.');
  }
  requireBackup(isRecord(value) && (value.version === 1 || value.version === 2 || value.version === 3 || value.version === 4
    || value.version === 5 || value.version === 6 || value.version === 7 || value.version === 8 || value.version === 9
    || value.version === 10), 'version');
  if (value.version < 3) requireBackup(!Object.hasOwn(value, 'nutrition'), 'legacy nutrition section');
  if (value.version < 4) requireBackup(!Object.hasOwn(value, 'money'), 'legacy money section');
  if (value.version < 5) requireBackup(!Object.hasOwn(value, 'habitQuantities'), 'legacy habit quantities');
  if (value.version < 9) requireBackup(!Object.hasOwn(value, 'reflections'), 'legacy reflections');
  const { habits, planner } = value;
  requireBackup(isRecord(habits) && isRecord(planner), 'storage sections');

  const habitIds = new Set<string>();
  const nameKeys = new Set<string>();
  for (const { id, label, name_key, archived } of backupRows(habits.habits, 'habits')) {
    // Earlier native saves could leave trailing space or an empty prefix in both stored fields.
    requireBackup(isId(id) && id !== liftingId && isSavedText(label, habitNameLimit)
      && name_key === label.normalize('NFC').toLowerCase() && name_key !== liftingId
      && (archived === 0 || archived === 1), 'habit');
    requireBackup(!habitIds.has(id) && !nameKeys.has(name_key), 'habit duplicate key');
    habitIds.add(id);
    nameKeys.add(name_key);
  }

  const unscheduledHabits = new Set(habitIds);
  const scheduleKeys = new Set<string>();
  for (const { habit_id, effective_from, weekday_mask } of backupRows(habits.schedules, 'schedules')) {
    requireBackup(isId(habit_id) && habitIds.has(habit_id) && typeof effective_from === 'string'
      && (isDate(effective_from) || presetHabits.some(({ id, schedule }) => id === habit_id && schedule[0].from === effective_from))
      && typeof weekday_mask === 'number' && Number.isInteger(weekday_mask)
      && weekday_mask >= 1 && weekday_mask <= allWeekdays, 'habit schedule');
    unscheduledHabits.delete(habit_id);
    addKey(scheduleKeys, 'habit schedule', habit_id, effective_from);
  }
  requireBackup(unscheduledHabits.size === 0, 'habit missing schedule');

  const checkInKeys = new Set<string>();
  const legacyLifted: string[] = [];
  for (const { date_key, habit_id } of backupRows(habits.checkIns, 'check-ins')) {
    // Check-in history may include Lifting and IDs without a current definition.
    requireBackup(isDate(date_key) && isId(habit_id), 'check-in');
    addKey(checkInKeys, 'check-in', date_key, habit_id);
    if (habit_id === liftingId) legacyLifted.push(date_key);
  }

  const recurringTaskIds = new Set<string>();
  const taskKeys = new Set<string>();
  for (const { id, title, date_key, completed, completed_on, visibility, weekday_mask } of backupRows(planner.tasks, 'tasks')) {
    // Version 1 is exported after the legacy completed flag has been migrated.
    requireBackup(isId(id) && isSavedText(title, taskTitleLimit) && isDate(date_key)
      && completed === 0 && typeof visibility === 'string' && Object.hasOwn(taskVisibilityLabels, visibility)
      && typeof weekday_mask === 'number' && Number.isInteger(weekday_mask) && weekday_mask >= 0 && weekday_mask <= allWeekdays
      && (completed_on === null || (weekday_mask === 0 && isDate(completed_on))), 'task');
    addKey(taskKeys, 'task', id);
    if (weekday_mask !== 0) recurringTaskIds.add(id);
  }

  const occurrenceKeys = new Set<string>();
  for (const { task_id, date_key } of backupRows(planner.taskOccurrences, 'task occurrences')) {
    // A completed occurrence can predate the task's current date or fall outside its current schedule.
    requireBackup(isId(task_id) && recurringTaskIds.has(task_id) && isDate(date_key), 'task occurrence');
    addKey(occurrenceKeys, 'task occurrence', task_id, date_key);
  }

  const appointmentKeys = new Set<string>();
  for (const { id, title, date_key, time, end_time } of backupRows(planner.appointments, 'appointments')) {
    requireBackup(isId(id) && isSavedText(title, appointmentTitleLimit) && isDate(date_key)
      && typeof time === 'string' && appointmentTimePattern.test(time)
      && (end_time === undefined || (value.version === 10 && typeof end_time === 'string'
        && appointmentTimePattern.test(end_time) && end_time > time)),
      'appointment');
    addKey(appointmentKeys, 'appointment', id);
  }

  if (value.version === 1) {
    requireBackup(!Object.hasOwn(value, 'notes'), 'version 1 notes section');
    return {
      ...(value as BackupV1), version: 9, habitQuantities: emptyQuantities,
      notes: { folders: [], notes: [] }, nutrition: nutritionData(emptyNutrition, legacyLifted), money: emptyMoney, reflections: [],
    };
  }

  const { notes } = value;
  requireBackup(isRecord(notes), 'notes section');
  const folderIds = new Set<string>();
  const folderNameKeys = new Set<string>();
  for (const { id, name, name_key } of backupRows(notes.folders, 'note folders')) {
    requireBackup(isId(id) && typeof name_key === 'string' && isSavedFolderName(name, name_key), 'note folder');
    requireBackup(!folderIds.has(id) && !folderNameKeys.has(name_key), 'note folder duplicate key');
    folderIds.add(id);
    folderNameKeys.add(name_key);
  }
  const noteIds = new Set<string>();
  for (const { id, text, date_key, created_at, folder_id } of backupRows(notes.notes, 'notes')) {
    requireBackup(isId(id) && typeof text === 'string' && text.trim().length > 0 && isDate(date_key)
      && Number.isSafeInteger(created_at) && (folder_id === null || (isId(folder_id) && folderIds.has(folder_id))), 'note');
    addKey(noteIds, 'note', id);
  }

  return {
    ...(value as BackupV2 | BackupV3 | BackupV4 | BackupV5 | BackupV6 | BackupV7 | BackupV8 | BackupV9), version: 9,
    habitQuantities: value.version >= 5 ? quantityData(value.habitQuantities, habits as BackupV1['habits'], habitIds, scheduleKeys) : emptyQuantities,
    nutrition: nutritionData(value.version >= 3 ? value.nutrition : emptyNutrition, value.version >= 6 ? null : legacyLifted),
    money: value.version >= 4 ? moneyData(value.money, value.version) : emptyMoney,
    reflections: value.version >= 9 ? reflectionData(value.reflections) : [],
  };
}

async function assertEmptyTables(db: SnapshotDatabase, schema: 'main' | 'restore_planner', tables: readonly string[]) {
  const existing = await db.getAllAsync<{ name: string }>(`SELECT name FROM ${schema}.sqlite_schema WHERE type = 'table'`);
  for (const table of tables) {
    if (!existing.some(({ name }) => name === table)) continue;
    const [row] = await db.getAllAsync(`SELECT 1 FROM ${schema}.${table} LIMIT 1`);
    if (row) throw new RestoreRequiresCleanInstallationError();
  }
}

function isPristineHabits({ habits: { habits, schedules, checkIns }, habitQuantities }: HabitBackup) {
  if (habitQuantities.settings.length || habitQuantities.targets.length || habitQuantities.entries.length) {
    return false;
  }
  if (!habits.length && !schedules.length && !checkIns.length) return true;
  return !checkIns.length && habits.length === presetHabits.length && schedules.length === presetHabits.length
    && presetHabits.every(({ id, label, schedule: [first] }, index) => {
      const habit = habits[index];
      return habit.id === id && habit.label === label && habit.name_key === habitNameKey(label) && habit.archived === 0
        && schedules.some((row) => row.habit_id === id && row.effective_from === first.from && row.weekday_mask === first.weekdayMask);
    });
}

async function assertPristineHabits(db: SnapshotDatabase, version = 3) {
  if (!isPristineHabits(await readHabitBackup(db, version))) throw new RestoreRequiresCleanInstallationError();
}

export async function assertPristineHabitsBeforeMigration(db: SnapshotDatabase) {
  const [{ user_version }] = await db.getAllAsync<{ user_version: number }>('PRAGMA user_version');
  if (user_version === 0) await assertEmptyTables(db, 'main', ['habit_check_ins']);
  else await assertPristineHabits(db, user_version);
}

const noteTables = ['note_folders', 'notes'];
// Untouched target defaults can be replaced by an imported backup on a clean installation.
const nutritionTables = ['meal_logs', 'meal_favorites', 'food_ingredients', 'nutrition_targets', 'lifting_plans', 'nutrition_day_modes'];
const moneyTables = ['money_entries', 'money_monthly_limits'];
const reflectionTables = ['daily_reflections'];
const plannerTables = [
  'planner_tasks', 'planner_task_occurrences', 'planner_appointments', ...noteTables, ...nutritionTables, ...moneyTables, ...reflectionTables,
];

async function databasePath(db: SnapshotDatabase) {
  const databases = await db.getAllAsync<{ name: string; file: string }>('PRAGMA database_list');
  const path = databases.find(({ name }) => name === 'main')?.file;
  if (!path) throw new Error('Restore requires file-backed databases.');
  return path;
}

function assertSharedPlanner(path: string, other: string, area: string) {
  if (path !== other) {
    throw new Error(area === 'Appointments'
      ? 'Restore requires one separate database for Planner.'
      : `${area} and Planner must share a database.`);
  }
}

async function preparePlannerPath(
  tasks: PlannerSource, appointments: PlannerSource, notes: PlannerSource, nutrition: PlannerSource,
  money: PlannerSource, reflections: PlannerSource, clean: boolean,
) {
  const before = (tables: readonly string[]) => clean
    ? (db: SnapshotDatabase) => assertEmptyTables(db, 'main', tables)
    : undefined;
  const plannerPath = await databasePath(await tasks.prepareDatabase(before(plannerTables)));
  assertSharedPlanner(plannerPath, await databasePath(await appointments.prepareDatabase()), 'Appointments');
  assertSharedPlanner(plannerPath, await databasePath(await notes.prepareDatabase(before(noteTables))), 'Notes');
  assertSharedPlanner(plannerPath, await databasePath(await nutrition.prepareDatabase(before(nutritionTables))), 'Nutrition');
  assertSharedPlanner(plannerPath, await databasePath(await money.prepareDatabase(before(moneyTables))), 'Money');
  assertSharedPlanner(plannerPath, await databasePath(await reflections.prepareDatabase(before(reflectionTables))), 'Reflection');
  return plannerPath;
}

async function withAttachedPlanner<Result>(db: RestoreDatabase, plannerPath: string, work: () => Promise<Result>) {
  if (plannerPath === await databasePath(db)) throw new Error('Restore requires one separate database for Planner.');
  // SQLite commits both rollback journals together when the main database is file-backed.
  await db.runAsync('ATTACH DATABASE ? AS restore_planner', plannerPath);
  try {
    await db.execAsync('BEGIN IMMEDIATE');
    try {
      for (const schema of ['main', 'restore_planner']) {
        const [{ journal_mode }] = await db.getAllAsync<{ journal_mode: string }>(`PRAGMA ${schema}.journal_mode`);
        const [{ synchronous }] = await db.getAllAsync<{ synchronous: number }>(`PRAGMA ${schema}.synchronous`);
        if (!['delete', 'truncate', 'persist'].includes(journal_mode) || synchronous === 0) {
          throw new Error('Restore requires durable rollback journals for both databases.');
        }
      }
      const result = await work();
      await db.execAsync('COMMIT');
      return result;
    } catch (error) {
      // SQLite can already have rolled back after a failed write. Preserve that write error.
      await db.execAsync('ROLLBACK').catch(() => {});
      throw error;
    }
  } finally {
    await db.execAsync('DETACH DATABASE restore_planner');
  }
}

export async function restoreBackup(
  json: string,
  habits: { withRestoreDatabase: (work: (db: RestoreDatabase) => Promise<void>) => Promise<void> },
  tasks: PlannerSource,
  appointments: PlannerSource,
  notes: PlannerSource,
  nutrition: PlannerSource,
  money: PlannerSource,
  reflections: PlannerSource,
): Promise<void> {
  const backup = parseBackup(json);
  await habits.withRestoreDatabase(async (db) => {
    const plannerPath = await preparePlannerPath(tasks, appointments, notes, nutrition, money, reflections, true);
    await withAttachedPlanner(db, plannerPath, async () => {
      await assertPristineHabits(db);
      await assertEmptyTables(db, 'restore_planner', plannerTables);
      await writeBackup(db, backup);
    });
  });
}

type SyncBackupSources = {
  withDataDatabase: <Result>(work: (db: RestoreDatabase) => Promise<Result>) => Promise<Result>;
};

async function readSyncBackup(db: RestoreDatabase): Promise<BackupV9> {
  return { version: 9, ...await readHabitBackup(db), ...await readPlannerBackup(db, 'restore_planner') };
}

function plannerHasEnds(planner: BackupV9['planner']) {
  return planner.appointments.some((appointment) => appointment.end_time !== undefined);
}

function snapshot(backup: BackupV9): LocalSnapshot {
  const { habits, habitQuantities, planner, notes, nutrition, money, reflections } = backup;
  // Older clients require an appointment array. Fail their validation before they can drop end times.
  const plannerPayload = plannerHasEnds(planner) ? {
    ...planner, appointments: { version: 1, rows: planner.appointments },
  } : planner;
  return {
    habits: { payload: JSON.stringify({ habits, habitQuantities }), pristine: isPristineHabits(backup) },
    planner: { payload: JSON.stringify(plannerPayload), pristine: !planner.tasks.length && !planner.appointments.length },
    notes: { payload: JSON.stringify(notes), pristine: !notes.folders.length && !notes.notes.length },
    nutrition: {
      payload: JSON.stringify(nutrition),
      pristine: !nutrition.logs.length && !nutrition.favorites.length && !nutrition.ingredients.length
        && !nutrition.targets && !nutrition.plans.length && !nutrition.dayModes.length && !nutrition.baseline.legacy,
    },
    money: { payload: JSON.stringify(money), pristine: !money.entries.length && !money.monthlyLimits.length },
    reflections: { payload: JSON.stringify(reflections), pristine: !reflections.length },
  };
}

async function replaceSyncSections(db: RestoreDatabase, versions: Partial<Record<SyncSection, string>>) {
  const data = await readSyncBackup(db);
  let version = plannerHasEnds(data.planner) ? 10 : 9;
  const sections = syncSections.filter((section) => versions[section] !== undefined);
  for (const section of sections) {
    const value: unknown = JSON.parse(versions[section]!);
    if (section === 'habits') {
      requireBackup(isRecord(value), section);
      data.habits = value.habits as BackupV9['habits'];
      data.habitQuantities = value.habitQuantities as BackupV9['habitQuantities'];
    } else if (section === 'planner') {
      requireBackup(isRecord(value), section);
      const { appointments } = value;
      if (isRecord(appointments)) {
        requireBackup(appointments.version === 1 && Array.isArray(appointments.rows), 'appointment format');
        data.planner = { ...value, appointments: appointments.rows } as BackupV9['planner'];
        version = 10;
      } else {
        data.planner = value as BackupV9['planner'];
        version = 9;
      }
    } else {
      Object.assign(data, { [section]: value });
    }
  }
  const checked = parseBackup(JSON.stringify({ ...data, version }));

  const tables: Record<SyncSection, readonly string[]> = {
    habits: ['habit_quantity_entries', 'habit_check_ins'],
    planner: ['planner_task_occurrences', 'planner_tasks', 'planner_appointments'],
    notes: ['notes', 'note_folders'],
    nutrition: nutritionTables,
    money: moneyTables,
    reflections: reflectionTables,
  };
  for (const section of sections) {
    const schema = section === 'habits' ? 'main' : 'restore_planner';
    await db.execAsync(tables[section].map((table) => `DELETE FROM ${schema}.${table};`).join('\n'));
  }
  await writeBackup(db, checked, sections);
}

export function createSyncBackupStore(
  habits: SyncBackupSources,
  tasks: PlannerSource,
  appointments: PlannerSource,
  notes: PlannerSource,
  nutrition: PlannerSource & { prepareTargets: () => Promise<void> },
  money: PlannerSource,
  reflections: PlannerSource,
): SyncStore {
  return {
    async transaction(work) {
      const plannerPath = await preparePlannerPath(tasks, appointments, notes, nutrition, money, reflections, false);
      // Nutrition initialization reads Habits and must finish before entering the Habits queue.
      await nutrition.prepareTargets();
      return habits.withDataDatabase((db) => withAttachedPlanner(db, plannerPath, async () => {
        await db.execAsync(`
          CREATE TABLE IF NOT EXISTS main.private_sync_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            state TEXT NOT NULL
          );
        `);
        const [row] = await db.getAllAsync<{ state: string }>('SELECT state FROM main.private_sync_state WHERE id = 1');
        return work({
          state: row ? JSON.parse(row.state) as SyncState : null,
          save: async (state) => {
            await db.runAsync(`
              INSERT INTO main.private_sync_state (id, state) VALUES (1, ?)
              ON CONFLICT (id) DO UPDATE SET state = excluded.state
            `, JSON.stringify(state));
          },
          read: async () => snapshot(await readSyncBackup(db)),
          replace: (versions) => replaceSyncSections(db, versions),
          newId: async () => {
            const [{ id }] = await db.getAllAsync<{ id: string }>('SELECT lower(hex(randomblob(16))) AS id');
            return id;
          },
        });
      }));
    },
  };
}

async function writeBackup(db: RestoreDatabase, backup: BackupV9, sections: readonly SyncSection[] = syncSections) {
  if (sections.includes('habits')) await writeBackupHabits(db, backup);
  if (sections.includes('planner')) await writeBackupPlanner(db, backup);
  if (sections.includes('notes')) await writeBackupNotes(db, backup);
  if (sections.includes('reflections')) await writeBackupReflections(db, backup);
  if (sections.includes('nutrition')) await writeBackupNutrition(db, backup);
  if (sections.includes('money')) await writeBackupMoney(db, backup);
}

async function writeBackupHabits(db: RestoreDatabase, { habits, habitQuantities }: BackupV9) {
  await db.execAsync('DELETE FROM main.habit_schedules; DELETE FROM main.habits;');
  // JSON escapes embedded NULs so the iOS native string binder passes all bytes to SQLite.
  await db.runAsync(`
    INSERT INTO main.habits (id, label, name_key, archived)
    SELECT value ->> '$.id', value ->> '$.label', value ->> '$.name_key', value ->> '$.archived'
    FROM json_each(?) ORDER BY CAST(key AS INTEGER)
  `, JSON.stringify(habits.habits));
  await db.runAsync(`
    INSERT INTO main.habit_schedules (habit_id, effective_from, weekday_mask)
    SELECT value ->> '$.habit_id', value ->> '$.effective_from', value ->> '$.weekday_mask'
    FROM json_each(?)
  `, JSON.stringify(habits.schedules));
  await db.runAsync(`
    INSERT INTO main.habit_check_ins (date_key, habit_id)
    SELECT value ->> '$.date_key', value ->> '$.habit_id'
    FROM json_each(?)
  `, JSON.stringify(habits.checkIns));
  await db.runAsync(`
    UPDATE main.habits SET quantity_unit = value ->> '$.unit', quantity_increment = value ->> '$.increment'
    FROM json_each(?) WHERE habits.id = value ->> '$.habit_id'
  `, JSON.stringify(habitQuantities.settings));
  await db.runAsync(`
    UPDATE main.habit_schedules SET target = value ->> '$.target'
    FROM json_each(?) WHERE habit_schedules.habit_id = value ->> '$.habit_id'
      AND habit_schedules.effective_from = value ->> '$.effective_from'
  `, JSON.stringify(habitQuantities.targets));
  await db.runAsync(`
    INSERT INTO main.habit_quantity_entries (habit_id, date_key, amount, previous_amount, revision)
    SELECT value ->> '$.habit_id', value ->> '$.date_key', value ->> '$.amount',
      value ->> '$.previous_amount', value ->> '$.revision'
    FROM json_each(?)
  `, JSON.stringify(habitQuantities.entries));
}

async function writeBackupPlanner(db: RestoreDatabase, { planner }: BackupV9) {
  await db.runAsync(`
    INSERT INTO restore_planner.planner_tasks (id, title, date_key, completed, completed_on, visibility, weekday_mask)
    SELECT value ->> '$.id', value ->> '$.title', value ->> '$.date_key', value ->> '$.completed',
      value ->> '$.completed_on', value ->> '$.visibility', value ->> '$.weekday_mask'
    FROM json_each(?) ORDER BY CAST(key AS INTEGER)
  `, JSON.stringify(planner.tasks));
  await db.runAsync(`
    INSERT INTO restore_planner.planner_task_occurrences (task_id, date_key)
    SELECT value ->> '$.task_id', value ->> '$.date_key'
    FROM json_each(?)
  `, JSON.stringify(planner.taskOccurrences));
  await db.runAsync(`
    INSERT INTO restore_planner.planner_appointments (id, title, date_key, time, end_time)
    SELECT value ->> '$.id', value ->> '$.title', value ->> '$.date_key', value ->> '$.time', value ->> '$.end_time'
    FROM json_each(?)
  `, JSON.stringify(planner.appointments));
}

async function writeBackupNotes(db: RestoreDatabase, { notes }: BackupV9) {
  await db.runAsync(`
    INSERT INTO restore_planner.note_folders (id, name, name_key)
    SELECT value ->> '$.id', value ->> '$.name', value ->> '$.name_key'
    FROM json_each(?)
  `, JSON.stringify(notes.folders));
  await db.runAsync(`
    INSERT INTO restore_planner.notes (id, text, date_key, created_at, folder_id)
    SELECT value ->> '$.id', value ->> '$.text', value ->> '$.date_key', value ->> '$.created_at', value ->> '$.folder_id'
    FROM json_each(?)
  `, JSON.stringify(notes.notes));
}

async function writeBackupReflections(db: RestoreDatabase, { reflections }: BackupV9) {
  await db.runAsync(`
    INSERT INTO restore_planner.daily_reflections (date_key, mood, text)
    SELECT value ->> '$.date_key', value ->> '$.mood', value ->> '$.text'
    FROM json_each(?)
  `, JSON.stringify(reflections));
}

async function writeBackupNutrition(db: RestoreDatabase, { nutrition }: BackupV9) {
  await db.runAsync(`
    INSERT INTO restore_planner.meal_logs (id, date_key, meal)
    SELECT value ->> '$.id', value ->> '$.date_key', value -> '$.meal'
    FROM json_each(?) ORDER BY CAST(key AS INTEGER)
  `, JSON.stringify(nutrition.logs));
  await db.runAsync(`
    INSERT INTO restore_planner.meal_favorites (id, name_key, meal)
    SELECT value ->> '$.id', value ->> '$.nameKey', value -> '$.meal' FROM json_each(?)
  `, JSON.stringify(nutrition.favorites.map((row) => ({ ...row, nameKey: row.meal.name.normalize('NFC').toLowerCase() }))));
  await db.runAsync(`
    INSERT INTO restore_planner.food_ingredients (id, name_key, ingredient)
    SELECT value ->> '$.id', value ->> '$.nameKey', value -> '$.ingredient' FROM json_each(?)
  `, JSON.stringify(nutrition.ingredients.map((row) => ({ ...row, nameKey: row.ingredient.name.normalize('NFC').toLowerCase() }))));
  await db.runAsync(`
    INSERT INTO restore_planner.lifting_plans (id, date_key)
    SELECT value ->> '$.id', value ->> '$.date_key' FROM json_each(?)
  `, JSON.stringify(nutrition.plans));
  if (nutrition.targets) {
    await db.runAsync('INSERT INTO restore_planner.nutrition_targets (id, targets) VALUES (1, ?)', JSON.stringify(nutrition.targets));
  }
  await db.runAsync(`
    INSERT INTO restore_planner.nutrition_target_baseline (id, baseline) VALUES (1, ?)
    ON CONFLICT (id) DO UPDATE SET baseline = excluded.baseline
  `, JSON.stringify(nutrition.baseline));
  await db.runAsync(`
    INSERT INTO restore_planner.nutrition_day_modes (date_key, mode)
    SELECT value ->> '$.date_key', value ->> '$.mode' FROM json_each(?)
  `, JSON.stringify(nutrition.dayModes));
}

async function writeBackupMoney(db: RestoreDatabase, { money }: BackupV9) {
  await db.runAsync(`
    INSERT INTO restore_planner.money_entries (id, date_key, category, satang, kind, name)
    SELECT value ->> '$.id', value ->> '$.date_key', value ->> '$.category', value ->> '$.satang', value ->> '$.kind', value ->> '$.name'
    FROM json_each(?) ORDER BY CAST(key AS INTEGER)
  `, JSON.stringify(money.entries));
  await db.runAsync(`
    INSERT INTO restore_planner.money_monthly_limits (month_key, satang)
    SELECT value ->> '$.month_key', value ->> '$.satang' FROM json_each(?)
  `, JSON.stringify(money.monthlyLimits));
}
