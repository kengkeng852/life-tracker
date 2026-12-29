import { parseLocalDate } from '../../src/dates/local-date.ts';
import { moneyPeriod, periodOptions, type Period } from '../../src/features/money/money-period.ts';
import type { Transaction } from '../../src/features/money/transaction.ts';

export type Search = Record<string, string | string[] | undefined>;
export type MoneySelection = { start: string; end: string; category: string };
type Filter = MoneySelection & {
  period: Period | 'Custom'; anchor: string; message?: string;
};

export function reportToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

export function reportFilters(search: Search, today: string, categories: string[]): Filter {
  const { start, end, period, anchor } = search;
  const category = typeof search.category === 'string' && categories.includes(search.category) ? search.category : '';
  const selected = periodOptions.find((option) => option === period);
  const mode = selected ?? 'Month';
  const date = typeof anchor === 'string' && parseLocalDate(anchor) ? anchor : today;
  const range = moneyPeriod(date, mode);
  const validRange = typeof start === 'string' && typeof end === 'string' && parseLocalDate(start) && parseLocalDate(end) && start <= end;
  if (validRange && (!selected || start !== range.start || end !== range.end)) {
    return { start, end, period: 'Custom', anchor: end, category };
  }
  return {
    start: range.start, end: range.end, period: mode, anchor: date, category,
    message: validRange || (start === undefined && end === undefined)
      ? undefined : 'Enter a valid date range. The selected period is shown below.',
  };
}

export function filterHref(period: Period, anchor: string, category: string) {
  const params = new URLSearchParams({ period, anchor });
  if (category) params.set('category', category);
  return '/?' + params;
}

export function reportCategories(entries: readonly Transaction[]) {
  return [...new Set(entries.map(({ category }) => category))].sort((a, b) => a.localeCompare(b, 'en'));
}

type Totals = { income: bigint; spent: bigint };
const totals = (): Totals => ({ income: 0n, spent: 0n });
function accumulate(sum: Totals, { kind, satang }: Transaction) {
  if (kind === 'expense') sum.spent += BigInt(satang);
  else sum.income += BigInt(satang);
}

export function moneyReport(entries: readonly Transaction[], filter: MoneySelection) {
  const visible = entries.filter(({ dateKey, category }) =>
    dateKey >= filter.start && dateKey <= filter.end && (!filter.category || filter.category === category)
  ).reverse().sort((a, b) => b.dateKey.localeCompare(a.dateKey));

  const total = totals();
  const weeks = new Map<string, Totals>();
  const categories = new Map<string, bigint>();
  for (const entry of visible) {
    accumulate(total, entry);
    const { start } = moneyPeriod(entry.dateKey, 'Week');
    const week = weeks.get(start) ?? totals();
    accumulate(week, entry);
    weeks.set(start, week);
    if (entry.kind === 'expense') {
      categories.set(entry.category, (categories.get(entry.category) ?? 0n) + BigInt(entry.satang));
    }
  }
  const spendingByCategory = [...categories].sort(([a, aTotal], [b, bTotal]) =>
    aTotal === bTotal ? a.localeCompare(b, 'en') : aTotal > bTotal ? -1 : 1
  );
  return { ...total, net: total.income - total.spent, weeks: [...weeks].reverse(), spendingByCategory, visible };
}

export function baht(satang: bigint | number) {
  const integer = BigInt(satang);
  const absolute = integer < 0n ? -integer : integer;
  return `${integer < 0n ? '−' : ''}฿${(absolute / 100n).toLocaleString('en-US')}.${(absolute % 100n).toString().padStart(2, '0')}`;
}

export function sharePercent(part: bigint, whole: bigint) {
  return whole > 0n ? Number(part * 1_000n / whole) / 10 : 0;
}
