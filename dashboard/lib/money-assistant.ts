import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { parseLocalDate } from '../../src/dates/local-date.ts';
import type { MoneySelection, moneyReport } from './money-report.ts';
import { isRecord } from './money-sync.ts';

const model = 'gpt-6-luna';
const maxInputTokens = 1_050_000;
const maxOutputTokens = 512;
const previewLifetime = 30 * 60 * 1000;

// Standard long-context uncached/cache-write and output ceilings with 10% headroom.
// Use the entire documented model context as a ceiling, including request framing.
export const requestCeilingMicros = upperCost(maxInputTokens, maxOutputTokens);

function upperCost(input: number, output: number) {
  return Math.ceil((25 * input + 100 * output) * 11 / 1000);
}

export function assistantConfig(env = process.env) {
  const key = env.OPENAI_API_KEY?.trim();
  const ledger = env.KENGY_ASSISTANT_LEDGER?.trim();
  return env.KENGY_ASSISTANT_ENABLED === 'true' && key && ledger && isAbsolute(ledger)
    ? { key, ledger } : null;
}

export function aggregateInput({ start, end }: MoneySelection, report: ReturnType<typeof moneyReport>) {
  return JSON.stringify({
    from: start, through: end, unit: 'THB satang (100 satang = 1 baht)',
    income: report.income.toString(), spending: report.spent.toString(), net: report.net.toString(),
    transactionCount: report.visible.length,
  }, null, 2);
}

type Confirmation = { id: string; expires: number; signature: string; selection: MoneySelection };

function signature(key: string, submission: Omit<Confirmation, 'signature'>, revision: number, input: string) {
  const { id, expires, selection: { start, end, category } } = submission;
  return createHmac('sha256', key).update(JSON.stringify([
    'kengy-money-assistant-v1', id, expires, start, end, category, revision, input,
  ])).digest();
}

export function assistantPreview(key: string, { start, end, category }: MoneySelection, revision: number, input: string) {
  const confirmation = { id: randomUUID(), expires: Date.now() + previewLifetime, selection: { start, end, category } };
  return { ...confirmation, signature: signature(key, confirmation, revision, input).toString('hex') };
}

export function parseConfirmation(value: unknown): Confirmation | null {
  if (!isRecord(value) || Object.keys(value).length !== 4 || !isRecord(value.selection)) return null;
  const { id, expires, signature, selection } = value;
  const { start, end, category } = selection;
  if (typeof id !== 'string' || !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/.test(id) ||
    typeof expires !== 'number' || !Number.isSafeInteger(expires) || typeof signature !== 'string' ||
    !/^[\da-f]{64}$/.test(signature) || Object.keys(selection).length !== 3 ||
    typeof start !== 'string' || typeof end !== 'string' || !parseLocalDate(start) || !parseLocalDate(end) || start > end ||
    typeof category !== 'string') return null;
  return { id, expires, signature, selection: { start, end, category } };
}

export function matchesPreview(key: string, confirmation: Confirmation, revision: number, input: string, now = Date.now()) {
  return confirmation.expires > now && timingSafeEqual(
    signature(key, confirmation, revision, input), Buffer.from(confirmation.signature, 'hex'),
  );
}

export async function requestExplanation(key: string, input: string, send = fetch) {
  const body = JSON.stringify({
    model, input, store: false, service_tier: 'default', max_output_tokens: maxOutputTokens,
    reasoning: { effort: 'none' },
    instructions: 'Explain these filtered Money totals in plain English in up to three sentences. Convert satang to baht accurately. Use only the provided facts. Avoid advice and guesses.',
  });
  if (Buffer.byteLength(body) > 1024) throw new Error('Money explanation request is too large.');
  const response = await send('https://api.openai.com/v1/responses', {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body, signal: AbortSignal.timeout(15_000), redirect: 'error', cache: 'no-store',
  });
  if (!response.ok) throw new Error('Money explanation request failed.');
  const result: unknown = await response.json();
  if (!isRecord(result) || result.status !== 'completed' || !Array.isArray(result.output)) {
    throw new Error('Money explanation is incomplete.');
  }
  const explanation = result.output.flatMap((item: unknown) => {
    if (!isRecord(item) || item.type !== 'message' || item.role !== 'assistant' || !Array.isArray(item.content)) return [];
    return item.content.flatMap((part: unknown) =>
      isRecord(part) && part.type === 'output_text' && typeof part.text === 'string' ? [part.text] : []);
  }).join('\n').trim();
  if (!explanation || explanation.length > 4096) throw new Error('Money explanation is unavailable.');
  const usage = isRecord(result.usage) ? result.usage : {};
  const { input_tokens: usedInput, output_tokens: usedOutput } = usage;
  const charged = typeof usedInput === 'number' && Number.isInteger(usedInput) && usedInput > 0 && usedInput <= maxInputTokens &&
    typeof usedOutput === 'number' && Number.isInteger(usedOutput) && usedOutput > 0 && usedOutput <= maxOutputTokens
    ? upperCost(usedInput, usedOutput) : requestCeilingMicros;
  return { explanation, charged };
}
