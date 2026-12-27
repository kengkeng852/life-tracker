import { parseLocalDate } from '../../dates/local-date.ts';

export type Expense = { id: string; dateKey: string; category: string; satang: number };
const maxSatang = 99_999_999_900;

export function parseBaht(input: string) {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(input.trim());
  const satang = match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : NaN;
  if (!Number.isSafeInteger(satang) || satang <= 0 || satang > maxSatang) {
    throw new RangeError('Enter a positive THB amount with at most two decimal places.');
  }
  return satang;
}

export function validateExpense(expense: Expense): Expense {
  const category = expense.category.trim().normalize('NFC');
  if (!category || category.length > 64) throw new RangeError('Enter a category of 1 to 64 characters.');
  if (!parseLocalDate(expense.dateKey)) throw new RangeError('Enter a date in YYYY-MM-DD format.');
  if (!Number.isSafeInteger(expense.satang) || expense.satang <= 0 || expense.satang > maxSatang) throw new RangeError('Enter a valid THB amount.');
  return { ...expense, category };
}

export function formatBaht(satang: number) {
  return `฿${(satang / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}
