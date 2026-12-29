'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { moneyCategoryLimit, moneyNameLimit } from '../../src/features/money/transaction.ts';
import { useDraftNavigation } from './draft-navigation';

type Fields = { kind: string; date: string; category: string; amount: string; name: string };
const blankFields = (date: string): Fields => ({ kind: 'expense', date, category: '', amount: '', name: '' });

export function EntryForm({ today, categories }: { today: string; categories: string[] }) {
  const [fields, setFields] = useState(() => blankFields(today));
  const [status, setStatus] = useState<{ phase: 'idle' | 'pending' | 'retry' | 'error' | 'saved'; message?: string }>({ phase: 'idle' });
  const operation = useRef<(Fields & { id: string }) | null>(null);
  const inFlight = useRef(false);
  const router = useRouter();
  const setDraftLocked = useDraftNavigation();

  function setField(field: keyof Fields, value: string) {
    setFields((current) => ({ ...current, [field]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setDraftLocked(true);
    setStatus({ phase: 'pending' });
    try {
      operation.current ??= { id: crypto.randomUUID(), ...fields };
      const response = await fetch('/api/money', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(operation.current),
        signal: AbortSignal.timeout(45_000),
      });
      const result = await response.json();
      if (!response.ok || result.saved !== true) {
        if (response.status === 400) {
          operation.current = null;
          setDraftLocked(false);
        }
        setStatus({ phase: response.status === 400 ? 'error' : 'retry', message: result.message || 'Retry to confirm this save.' });
        return;
      }
      operation.current = null;
      setDraftLocked(false);
      setFields(blankFields(today));
      setStatus({ phase: 'saved', message: 'Entry saved. Check the report filters to find it.' });
      router.refresh();
    } catch {
      setStatus({ phase: 'retry', message: 'The save could not be confirmed. Reconnect and retry this entry.' });
    } finally {
      inFlight.current = false;
    }
  }

  const pending = status.phase === 'pending';
  const retry = status.phase === 'retry';
  return (
    <form onSubmit={submit} className="stack">
      <fieldset disabled={pending || retry} className="stack" aria-label="Transaction details">
        <div className="field-row">
          <label>Type<select value={fields.kind} onChange={(event) => setField('kind', event.target.value)}>
            <option value="expense">Expense</option><option value="income">Income</option>
          </select></label>
          <label>Date<input type="date" value={fields.date} onChange={(event) => setField('date', event.target.value)} required /></label>
        </div>
        <label>Category<input required list="money-categories" maxLength={moneyCategoryLimit} value={fields.category}
          onChange={(event) => setField('category', event.target.value)} /></label>
        <datalist id="money-categories">
          {categories.map((category) => <option key={category} value={category} />)}
        </datalist>
        {fields.kind === 'expense' && <label>Expense name <small>(optional)</small>
          <input maxLength={moneyNameLimit} value={fields.name} onChange={(event) => setField('name', event.target.value)} />
        </label>}
        <label>Amount (THB)<input inputMode="decimal" required value={fields.amount}
          onChange={(event) => setField('amount', event.target.value)} /></label>
      </fieldset>
      {status.message && <p className="notice" role={status.phase === 'saved' ? 'status' : 'alert'}>{status.message}</p>}
      <button className="primary" disabled={pending}>{pending ? 'Saving…' : retry ? 'Retry this entry' : 'Save entry'}</button>
    </form>
  );
}
