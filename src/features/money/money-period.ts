import { localDateKey, parseLocalDate, shiftLocalDay } from '../../dates/local-date.ts';
import type { Transaction } from './transaction.ts';

export const periodOptions = ['Day', 'Week', 'Month'] as const;
export type Period = typeof periodOptions[number];

export function isMoneyMonth(value: unknown): value is string {
  return typeof value === 'string' && /^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/.test(value);
}

export type MonthlyBudget = { limit: number | null; spent: number };

export function moneyPeriod(dateKey: string, period: Period) {
  const date = parseLocalDate(dateKey);
  if (!date) throw new RangeError('Enter a date in YYYY-MM-DD format.');
  let start = date;
  let end = date;
  if (period === 'Week') {
    start = shiftLocalDay(date, -((date.getDay() + 6) % 7));
    end = shiftLocalDay(start, 6);
  } else if (period === 'Month') {
    start = new Date(date);
    end = new Date(date);
    start.setDate(1);
    end.setMonth(end.getMonth() + 1, 0);
  }
  const startKey = start.getFullYear() < 1 ? '0001-01-01' : localDateKey(start);
  const endKey = end.getFullYear() > 9999 ? '9999-12-31' : localDateKey(end);
  return {
    start: startKey,
    end: endKey,
    earlier: startKey === '0001-01-01' ? null : localDateKey(shiftLocalDay(start, -1)),
    later: endKey === '9999-12-31' ? null : localDateKey(shiftLocalDay(end, 1)),
  };
}

export function summarizeMoney(entries: readonly Transaction[]) {
  let spent = 0;
  let income = 0;
  const categories = new Map<string, number>();
  for (const { category, satang, kind } of entries) {
    if (kind === 'income') {
      income += satang;
      continue;
    }
    spent += satang;
    categories.set(category, (categories.get(category) ?? 0) + satang);
  }
  const spendingByCategory = [...categories].sort(([first, a], [second, b]) => b - a || (first < second ? -1 : 1));
  return { spent, income, net: income - spent, spendingByCategory };
}
