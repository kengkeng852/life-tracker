const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const { localDateKey, shiftLocalDay } = require('../src/dates/local-date.ts');
const { createCheckInSession } = require('../src/features/habits/checkInSession.ts');
const { checkInStatus, presetHabits, summarizeHabitWeek, weekFor } = require('../src/features/habits/checkIns.ts');
const { liftingId, liftingWeek } = require('../src/features/habits/lifting.ts');
const { moneyPeriod, summarizeMoney } = require('../src/features/money/money-period.ts');
const { captureDateLabel, captureSections } = require('../src/features/notes/note-history.ts');
const { createAppointmentStorage } = require('../src/storage/appointment-storage.ts');
const { exportBackup } = require('../src/storage/backup.ts');
const { createCheckInStorage } = require('../src/storage/checkInStorage.ts');
const { createMoneyStorage } = require('../src/storage/money-storage.ts');
const { createNoteStorage } = require('../src/storage/note-storage.ts');
const { createNutritionStorage } = require('../src/storage/nutrition-storage.ts');
const { createReflectionStorage } = require('../src/storage/reflection-storage.ts');
const { createTaskStorage } = require('../src/storage/task-storage.ts');

const today = new Date(2026, 11, 27, 12);
const todayKey = localDateKey(today);
const samples = 21;

function fixture(directory) {
  const habitsPath = join(directory, 'kengy.db');
  const plannerPath = join(directory, 'planner.db');
  const connections = [];
  let rowsRead = 0;

  function connect(path) {
    const db = new DatabaseSync(path);
    connections.push(db);
    return db;
  }

  function open(path) {
    return async () => {
      const db = connect(path);
      return {
        execAsync: async (sql) => db.exec(sql),
        getAllAsync: async (sql, ...args) => {
          const rows = db.prepare(sql).all(...args);
          rowsRead += rows.length;
          return rows;
        },
        runAsync: async (sql, ...args) => db.prepare(sql).run(...args),
        async withTransactionAsync(work) {
          db.exec('BEGIN');
          try {
            await work();
            db.exec('COMMIT');
          } catch (error) {
            db.exec('ROLLBACK');
            throw error;
          }
        },
      };
    };
  }

  return {
    stores() {
      const planner = open(plannerPath);
      return {
        habits: createCheckInStorage(open(habitsPath)),
        appointments: createAppointmentStorage(planner),
        tasks: createTaskStorage(planner),
        money: createMoneyStorage(planner),
        notes: createNoteStorage(planner),
        nutrition: createNutritionStorage(planner),
        reflections: createReflectionStorage(planner),
      };
    },
    async seed(days) {
      const { habits, ...plannerStores } = this.stores();
      await habits.load();
      for (const store of Object.values(plannerStores)) await store.prepareDatabase();
      this.close();

      const habitDb = connect(habitsPath);
      const plannerDb = connect(plannerPath);
      const checkIn = habitDb.prepare('INSERT INTO habit_check_ins VALUES (?, ?)');
      const appointment = plannerDb.prepare('INSERT INTO planner_appointments (id, title, date_key, time) VALUES (?, ?, ?, ?)');
      const task = plannerDb.prepare('INSERT INTO planner_tasks (id, title, date_key, completed_on) VALUES (?, ?, ?, ?)');
      const note = plannerDb.prepare('INSERT INTO notes (id, text, date_key, created_at) VALUES (?, ?, ?, ?)');
      const meal = plannerDb.prepare('INSERT INTO meal_logs (id, date_key, meal) VALUES (?, ?, ?)');
      const transaction = plannerDb.prepare('INSERT INTO money_entries (id, date_key, category, satang, kind) VALUES (?, ?, ?, ?, ?)');
      const mealJson = JSON.stringify({ name: 'Sample lunch', nutrients: [400, 25, 50, 11] });
      habitDb.exec('BEGIN');
      plannerDb.exec('BEGIN');
      for (let offset = 1 - days; offset <= 0; offset += 1) {
        const date = shiftLocalDay(today, offset);
        const key = localDateKey(date);
        for (const habit of presetHabits) {
          if (habit.schedule[0].weekdayMask & (1 << date.getDay())) checkIn.run(key, habit.id);
        }
        if ([1, 3, 5].includes(date.getDay())) checkIn.run(key, liftingId);
        appointment.run(`event-${key}`, 'Sample appointment', key, '09:00');
        for (let index = 0; index < 2; index += 1) {
          task.run(`task-${key}-${index}`, 'Sample task', key, index === 0 ? key : null);
        }
        // One bounded unfinished task per day, so old rows do not all carry into today's list.
        meal.run(`meal-${key}`, key, mealJson);
        note.run(`note-${key}`, `Sample note ${key}\n${'Fictional daily log. '.repeat(8)}`, key, date.getTime());
        transaction.run(`expense-${key}`, key, 'Food', 8705, 'expense');
        if (date.getDate() === 1) transaction.run(`income-${key}`, key, 'Income', 100000, 'income');
      }
      plannerDb.exec("UPDATE planner_tasks SET visibility = 'day' WHERE completed_on IS NULL");
      habitDb.exec('COMMIT');
      plannerDb.exec('COMMIT');
      this.close();
    },
    rowCount: () => rowsRead,
    close() {
      for (const db of connections.splice(0)) db.close();
    },
  };
}

function summarize(values) {
  const sorted = values.toSorted((a, b) => a - b);
  return { median: +sorted[Math.floor(sorted.length / 2)].toFixed(3), p95: +sorted[Math.ceil(sorted.length * 0.95) - 1].toFixed(3) };
}

async function measure(db, results, label, work, after = () => {}) {
  const elapsed = [];
  const transferred = [];
  for (let index = -3; index < samples; index += 1) {
    const rowsBefore = db.rowCount();
    const start = performance.now();
    await work(index);
    if (index >= 0) {
      elapsed.push(performance.now() - start);
      transferred.push(db.rowCount() - rowsBefore);
    }
    after();
  }
  results.push({ path: label, ...summarize(elapsed), 'SQL rows (median)': summarize(transferred).median });
}

async function benchmark(db, days) {
  const results = [];
  const [habit] = presetHabits;
  const currentWeek = weekFor(today, 0);
  const assertCurrentHabit = (session, expected) => {
    const state = session.getSnapshot();
    assert.equal(state.phase, 'ready');
    assert.equal(checkInStatus(state.checkIns, today, habit, today), expected);
    return state.checkIns;
  };

  await measure(db, results, 'Habits launch storage + weekly review', async () => {
    const session = createCheckInSession(db.stores().habits);
    await session.load();
    const checkIns = assertCurrentHabit(session, 'Done');
    assert.equal(summarizeHabitWeek(checkIns, currentWeek, habit, today).completed, 7);
    assert.equal(liftingWeek(checkIns, currentWeek).completed, 3);
  }, () => db.close());

  const { habits } = db.stores();
  const session = createCheckInSession(habits);
  await session.load();
  await measure(db, results, 'Habits tap or undo through session', async (index) => {
    await session.toggle(today, habit, today);
    assertCurrentHabit(session, index % 2 === 0 ? 'Done' : 'Open');
  });
  db.close();

  const { habits: reopenedHabits, appointments, tasks, money, notes, nutrition } = db.stores();
  const reopened = createCheckInSession(reopenedHabits);
  await reopened.load();
  const checkIns = assertCurrentHabit(reopened, 'Done');
  await measure(db, results, 'Habits 20 previous week steps', async () => {
    for (let offset = -1; offset >= -20; offset -= 1) {
      const week = weekFor(today, offset);
      assert.equal(summarizeHabitWeek(checkIns, week, habit, today).completed, days === 7 ? 0 : 7);
      liftingWeek(checkIns, week);
    }
  });

  const historicalKey = localDateKey(shiftLocalDay(today, -5));
  await measure(db, results, 'Planner jump to saved day', async () => {
    const [schedule, dayTasks] = await Promise.all([appointments.list(historicalKey), tasks.list(historicalKey)]);
    assert.equal(schedule.length, 1);
    assert.equal(dayTasks.length, 2);
  });
  await measure(db, results, 'Nutrition jump to saved day', async () => {
    const [logs, , , , , state] = await Promise.all([
      nutrition.listMeals(historicalKey), nutrition.listFavorites(), nutrition.listIngredients(), nutrition.readTargets(),
      nutrition.listPlans(historicalKey), reopenedHabits.completedLifting(historicalKey),
    ]);
    assert.equal(logs.length, 1);
    assert.equal(state.has(historicalKey), false);
  });
  await measure(db, results, 'Money open saved month + totals', async () => {
    const { start, end } = moneyPeriod(historicalKey, 'Month');
    assert.ok(summarizeMoney(await money.list(start, end)).spent > 0);
  });
  await measure(db, results, 'Notes open + prepare history sections', async () => {
    const [library] = await Promise.all([notes.list(), notes.listFolders()]);
    const sections = captureSections(library);
    assert.equal(sections.length, days);
    for (const { key } of sections.slice(0, 7)) captureDateLabel(key);
  });
  const library = await notes.list();
  await measure(db, results, 'Notes find the earliest date', async () => {
    const earliest = localDateKey(shiftLocalDay(today, 1 - days));
    const sections = captureSections(library.filter(({ dateKey }) => dateKey.includes(earliest)));
    assert.equal(sections[0].key, earliest);
    assert.ok(captureDateLabel(earliest));
  });
  return results;
}

async function main() {
  const [option, outputDirectory, extra] = process.argv.slice(2);
  if (option && (option !== '--export' || !outputDirectory || extra)) {
    throw new Error('Usage: node tools/benchmark-history.cjs [--export <existing directory>]');
  }
  const fiveYears = Math.round((Date.UTC(2026, 11, 27) - Date.UTC(2021, 11, 27)) / 86_400_000);
  if (!outputDirectory) console.log(`${process.version} on ${process.platform}/${process.arch}, ${samples} samples per path (ms)`);
  for (const [label, days, fileName] of [['One week', 7, 'one-week'], ['Five years', fiveYears, 'five-years']]) {
    const directory = mkdtempSync(join(tmpdir(), 'kengy-benchmark-'));
    const db = fixture(directory);
    try {
      await db.seed(days);
      if (outputDirectory) {
        const { habits, tasks, appointments, notes, nutrition, money, reflections } = db.stores();
        const path = join(outputDirectory, `kengy-fictional-${fileName}.json`);
        writeFileSync(path, await exportBackup(habits, tasks, appointments, notes, nutrition, money, reflections), { flag: 'wx' });
        console.log(path);
      } else {
        console.log(`\n${label} (${days} days)`);
        console.table(await benchmark(db, days));
      }
    } finally {
      db.close();
      rmSync(directory, { recursive: true });
    }
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
