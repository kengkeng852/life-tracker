import { parseLocalDate } from '../../dates/local-date.ts';

export type TransactionKind = 'expense' | 'income';
export type Transaction = { id: string; dateKey: string; category: string; satang: number; kind: TransactionKind; name?: string };
const maxSatang = 99_999_999_900;
export const moneyCategoryLimit = 64;
export const moneyNameLimit = 100;

export function isTransactionKind(value: unknown): value is TransactionKind {
  return value === 'expense' || value === 'income';
}

export function isValidSatang(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= maxSatang;
}

export function normalizeMoneyCategory(category: string) {
  return category.trim().normalize('NFC');
}

export function parseBaht(input: string) {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(input.trim());
  const satang = match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : NaN;
  if (!isValidSatang(satang)) {
    throw new RangeError('Enter a positive THB amount with at most two decimal places.');
  }
  return satang;
}

export function validateTransaction(entry: Transaction): Transaction {
  if (!isTransactionKind(entry.kind)) throw new RangeError('Choose expense or income.');
  const category = normalizeMoneyCategory(entry.category);
  if (!category || category.length > moneyCategoryLimit) throw new RangeError('Enter a category of 1 to 64 characters.');
  if (!parseLocalDate(entry.dateKey)) throw new RangeError('Enter a date in YYYY-MM-DD format.');
  if (!isValidSatang(entry.satang)) throw new RangeError('Enter a valid THB amount.');
  if (entry.name === undefined) return { ...entry, category };
  const name = normalizeMoneyCategory(entry.name);
  if (entry.kind !== 'expense' || !name || name.length > moneyNameLimit) throw new RangeError('Enter an expense name of 1 to 100 characters.');
  return { ...entry, category, name };
}

export function formatBaht(satang: number, fixed = false) {
  return `${satang < 0 ? '−' : ''}฿${(Math.abs(satang) / 100).toLocaleString(undefined, { minimumFractionDigits: fixed ? 2 : 0, maximumFractionDigits: 2 })}`;
}
