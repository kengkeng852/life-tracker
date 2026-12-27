import { parseLocalDate } from '../../dates/local-date.ts';

export type TransactionKind = 'expense' | 'income';
export type Transaction = { id: string; dateKey: string; category: string; satang: number; kind: TransactionKind };
const maxSatang = 99_999_999_900;

export function parseBaht(input: string) {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(input.trim());
  const satang = match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : NaN;
  if (!Number.isSafeInteger(satang) || satang <= 0 || satang > maxSatang) {
    throw new RangeError('Enter a positive THB amount with at most two decimal places.');
  }
  return satang;
}

export function validateTransaction(entry: Transaction): Transaction {
  if (entry.kind !== 'expense' && entry.kind !== 'income') throw new RangeError('Choose expense or income.');
  const category = entry.category.trim().normalize('NFC');
  if (!category || category.length > 64) throw new RangeError('Enter a category of 1 to 64 characters.');
  if (!parseLocalDate(entry.dateKey)) throw new RangeError('Enter a date in YYYY-MM-DD format.');
  if (!Number.isSafeInteger(entry.satang) || entry.satang <= 0 || entry.satang > maxSatang) throw new RangeError('Enter a valid THB amount.');
  return { ...entry, category };
}

export function formatBaht(satang: number) {
  return `${satang < 0 ? '−' : ''}฿${(Math.abs(satang) / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}
