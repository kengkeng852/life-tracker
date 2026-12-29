import { closeSync, openSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { requestCeilingMicros } from './money-assistant.ts';

export const monthlyCapMicros = 2_400_000;

export function initializeAssistantLedger(file: string) {
  closeSync(openSync(file, 'wx', 0o600));
  const db = new DatabaseSync(file);
  try {
    db.exec(`CREATE TABLE assistant_usage (
      id TEXT PRIMARY KEY NOT NULL,
      month TEXT NOT NULL,
      micros INTEGER NOT NULL CHECK (micros > 0),
      settled INTEGER NOT NULL DEFAULT 0 CHECK (settled IN (0, 1))
    ) STRICT;
    CREATE INDEX assistant_usage_month ON assistant_usage(month);`);
  } finally {
    db.close();
  }
}

function openLedger(file: string) {
  if (!statSync(file).isFile()) throw new Error('The assistant usage ledger is unavailable.');
  const db = new DatabaseSync(file, { timeout: 1000 });
  try {
    db.exec('PRAGMA synchronous = FULL');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function reserveExplanation(file: string, id: string, now = new Date()) {
  const month = now.toISOString().slice(0, 7);
  const db = openLedger(file);
  try {
    db.exec('BEGIN IMMEDIATE');
    if (db.prepare('SELECT id FROM assistant_usage WHERE id = ?').get(id)) return 'duplicate';
    const usage = db.prepare('SELECT COALESCE(SUM(micros), 0) AS total FROM assistant_usage WHERE month = ?').get(month);
    if (typeof usage?.total !== 'number' || usage.total + requestCeilingMicros > monthlyCapMicros) return 'limit';
    db.prepare('INSERT INTO assistant_usage (id, month, micros) VALUES (?, ?, ?)').run(id, month, requestCeilingMicros);
    db.exec('COMMIT');
    return 'reserved';
  } finally {
    db.close();
  }
}

export function settleExplanation(file: string, id: string, micros: number) {
  if (!Number.isSafeInteger(micros) || micros < 1 || micros > requestCeilingMicros) return;
  const db = openLedger(file);
  try {
    db.prepare('UPDATE assistant_usage SET micros = ?, settled = 1 WHERE id = ? AND settled = 0').run(micros, id);
  } finally {
    db.close();
  }
}
