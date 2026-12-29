'use client';

import { useState } from 'react';
import type { assistantPreview } from '../lib/money-assistant';

type Result = { explanation: string } | { message: string };

export function MoneyExplanation({ preview, confirmation }: {
  preview: string; confirmation: ReturnType<typeof assistantPreview>;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function explain() {
    if (pending || result) return;
    setPending(true);
    try {
      const response = await fetch('/api/money/explain', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(confirmation),
      });
      setResult(await response.json());
    } catch {
      setResult({ message: 'The explanation could not be confirmed. Reload the report for a new preview.' });
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="panel stack explanation" aria-labelledby="explanation-heading">
      <div className="section-heading">
        <h2 id="explanation-heading">Explain these totals</h2>
        <button type="button" className="secondary" aria-expanded={open} aria-controls="explanation-preview"
          onClick={() => setOpen(!open)}>{open ? 'Hide preview' : 'Preview data'}</button>
      </div>
      <div id="explanation-preview" className="stack" hidden={!open}>
        <p>Confirm to send this report data to OpenAI for an explanation of the selected totals.</p>
        <pre>{preview}</pre>
        <div><button type="button" className="primary" disabled={pending || result !== null}
          onClick={() => void explain()}>Confirm and explain</button></div>
      </div>
      <div role="status">{pending ? 'Requesting an AI explanation…' : result && 'explanation' in result ?
        <p className="notice"><strong>AI explanation</strong><br />{result.explanation}</p> : null}</div>
      {result && 'message' in result && <p role="alert" className="notice">{result.message}</p>}
    </section>
  );
}
