// Persist integer thousandths so adding and undoing decimal increments is exact.
export const quantityMaximum = 999_999_999;
export const quantityUnitLimit = 20;

export type QuantitySettings = { unit: string; increment: number };
export type QuantityDraft = QuantitySettings & { target: number };
export type QuantityEntry = { amount: number; previousAmount: number | null; revision: string };
export type QuantityEntries = ReadonlyMap<string, ReadonlyMap<string, QuantityEntry>>;

export function isQuantityAmount(amount: unknown, minimum = 1): amount is number {
  return typeof amount === 'number' && Number.isInteger(amount) && amount >= minimum && amount <= quantityMaximum;
}

export function isQuantityUnit(unit: unknown): unit is string {
  return typeof unit === 'string' && unit.trim().length > 0 && unit.trim().length <= quantityUnitLimit && !unit.includes('\0');
}

export function isQuantityEntry(entry: { amount: unknown; previousAmount: unknown; revision: unknown }) {
  const { amount, previousAmount, revision } = entry;
  return isQuantityAmount(amount, 0)
    && (previousAmount === null || (isQuantityAmount(previousAmount, 0) && previousAmount < amount))
    && typeof revision === 'string' && /^q-[a-z0-9-]{1,80}$/.test(revision);
}

export function parseQuantityAmount(text: string) {
  const value = text.trim();
  if (!/^(?:[0-9]{1,6}(?:[.,][0-9]{1,3})?|[.,][0-9]{1,3})$/.test(value)) return 0;
  const [whole, fraction = ''] = value.split(/[.,]/);
  return Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
}

export function formatQuantityAmount(amount: number) {
  return String(amount / 1000);
}

export function formatQuantityProgress(amount: number, target: number | undefined, unit: string) {
  return target === undefined ? `${formatQuantityAmount(amount)} ${unit}`
    : `${formatQuantityAmount(amount)} of ${formatQuantityAmount(target)} ${unit}`;
}

export function setQuantityEntry(entries: QuantityEntries | undefined, dateKey: string, habitId: string, entry: QuantityEntry): QuantityEntries {
  const result = new Map(entries);
  const day = new Map(result.get(dateKey));
  day.set(habitId, entry);
  result.set(dateKey, day);
  return result;
}
