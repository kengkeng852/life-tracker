import { parseLocalDate } from '../../src/dates/local-date.ts';
import { isMoneyMonth } from '../../src/features/money/money-period.ts';
import {
  isTransactionKind, isValidSatang, normalizeMoneyCategory, parseBaht,
  validateTransaction, type Transaction,
} from '../../src/features/money/transaction.ts';

type Snapshot = { revision: number; payload: string; entries: Transaction[] };
export type MoneyRemote = {
  read(): Promise<{ revision: unknown; payload: unknown } | null>;
  receipt(id: string): Promise<unknown>;
  push(revision: number, id: string, payload: string): Promise<unknown>;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const emptyPayload = '{"entries":[],"monthlyLimits":[]}';
const invalidPayload = 'The Money format could not be read. Check the cloud copy in the mobile app.';

export class InvalidMoneyPayload extends Error {
  constructor() { super(invalidPayload); }
}

export class MoneyConflict extends Error {}

const validId = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const validRevision = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2_147_483_647;

export async function readMoney(remote: MoneyRemote): Promise<Snapshot> {
  const row = await remote.read();
  if (!row) return { revision: 0, payload: emptyPayload, entries: [] };
  if (!validRevision(row.revision) || typeof row.payload !== 'string') throw new InvalidMoneyPayload();
  const entries = decodeEntries(row.payload);
  return { revision: row.revision, payload: row.payload, entries };
}

function decodeEntries(payload: string): Transaction[] {
  try {
    const document: unknown = JSON.parse(payload);
    if (!isRecord(document) || !Array.isArray(document.entries) || !Array.isArray(document.monthlyLimits)) {
      throw new InvalidMoneyPayload();
    }
    const months = new Set<string>();
    for (const limit of document.monthlyLimits) {
      if (!isRecord(limit) || !isMoneyMonth(limit.month_key) || !isValidSatang(limit.satang) || months.has(limit.month_key)) {
        throw new InvalidMoneyPayload();
      }
      months.add(limit.month_key);
    }

    const ids = new Set<string>();
    return document.entries.map((row: unknown) => {
      if (!isRecord(row)) throw new InvalidMoneyPayload();
      const { id, date_key, category, kind, satang, name } = row;
      if (!validId(id) || ids.has(id) || typeof date_key !== 'string' || typeof category !== 'string' ||
        category !== normalizeMoneyCategory(category) || !isTransactionKind(kind) || !isValidSatang(satang) ||
        (name !== undefined && (typeof name !== 'string' || name !== normalizeMoneyCategory(name)))) {
        throw new InvalidMoneyPayload();
      }
      const transaction = validateTransaction({ id, dateKey: date_key, category, kind, satang, name });
      ids.add(id);
      return transaction;
    });
  } catch {
    throw new InvalidMoneyPayload();
  }
}

export function parseEntry(input: unknown): Transaction {
  if (!isRecord(input)) throw new RangeError('Enter a transaction.');
  const { id, date, amount, category, kind, name } = input;
  if (typeof id !== 'string' || !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(id)) {
    throw new RangeError('Open a new Money entry and try again.');
  }
  if (typeof date !== 'string' || !parseLocalDate(date) || typeof amount !== 'string' ||
    typeof category !== 'string' || !isTransactionKind(kind) || typeof name !== 'string') {
    throw new RangeError('Check the date, category, and amount.');
  }
  const entry = validateTransaction({
    id: id.toLowerCase(), dateKey: date, satang: parseBaht(amount), category, kind,
    name: kind === 'expense' && name.trim() ? name : undefined,
  });
  return entry;
}

function append(payload: string, entry: Transaction) {
  // C1 uses JSON text. Retain large numbers in fields this dashboard does not interpret.
  const losslessJson = JSON as unknown as {
    parse(text: string, reviver: (key: string, value: unknown, context?: { source?: string }) => unknown): unknown;
    rawJSON(text: string): object;
  };
  const document = losslessJson.parse(payload, (_key, value, context) =>
    typeof value === 'number' && context?.source ? losslessJson.rawJSON(context.source) : value
  ) as { entries: unknown[] };
  document.entries.push({
    id: entry.id, date_key: entry.dateKey, category: entry.category,
    satang: entry.satang, kind: entry.kind, name: entry.name,
  });
  return JSON.stringify(document);
}

export async function addEntry(remote: MoneyRemote, entry: Transaction) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const receipt = await remote.receipt(entry.id);
    if (validRevision(receipt)) return;
    if (receipt !== null) throw new Error('Invalid Money receipt.');

    const snapshot = await readMoney(remote);
    if (snapshot.entries.some(({ id }) => id === entry.id)) {
      // The same request can win after the first receipt check and before this read.
      if (validRevision(await remote.receipt(entry.id))) return;
      throw new MoneyConflict('This entry ID is already in use.');
    }
    const result = await remote.push(snapshot.revision, entry.id, append(snapshot.payload, entry));
    if (result === snapshot.revision + 1) return;
    if (result !== 0) throw new Error('Invalid Money acknowledgement.');
  }
  throw new MoneyConflict('Money is changing on another device. Try saving this entry again.');
}
