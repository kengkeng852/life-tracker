import type { NextRequest } from 'next/server';
import { reserveExplanation, settleExplanation } from '../../../../lib/assistant-ledger';
import { dashboardClient, moneyRemote, verifyOwner } from '../../../../lib/dashboard-server';
import { aggregateInput, assistantConfig, matchesPreview, parseConfirmation, requestExplanation } from '../../../../lib/money-assistant';
import { moneyReport } from '../../../../lib/money-report';
import { readMoney } from '../../../../lib/money-sync';

export const runtime = 'nodejs';

function reply(body: { message: string } | { explanation: string }, status: number) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: NextRequest) {
  const origin = URL.parse(request.headers.get('origin') ?? '');
  if (!origin || origin.host !== request.headers.get('host') ||
    !['https:', 'http:'].includes(origin.protocol) || origin.protocol !== new URL(request.url).protocol ||
    (request.headers.has('sec-fetch-site') && request.headers.get('sec-fetch-site') !== 'same-origin') ||
    request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return reply({ message: 'Open the dashboard and try again.' }, 403);
  }

  const config = assistantConfig();
  if (!config) return reply({ message: 'AI explanations are unavailable.' }, 503);

  try {
    const client = await dashboardClient(true);
    if (!client) return reply({ message: 'The dashboard connection needs to be configured.' }, 503);
    const access = await verifyOwner(client);
    if (access === 'signed-out') return reply({ message: 'Sign in and open a new preview.' }, 401);
    if (access === 'denied') return reply({ message: 'AI explanations require the sync owner account.' }, 403);
    if (access !== 'owner') return reply({ message: 'Cloud sign-in is temporarily unavailable.' }, 503);

    const confirmation = parseConfirmation(await request.json().catch(() => null));
    if (!confirmation) return reply({ message: 'Open a new preview and try again.' }, 400);

    const snapshot = await readMoney(moneyRemote(client));
    const { selection } = confirmation;
    const report = moneyReport(snapshot.entries, selection);
    const input = aggregateInput(selection, report);
    if (report.visible.length === 0 || !matchesPreview(config.key, confirmation, snapshot.revision, input)) {
      return reply({ message: 'This preview expired or Money changed. Reload the report and review the latest totals.' }, 409);
    }

    const reservation = reserveExplanation(config.ledger, confirmation.id);
    if (reservation === 'duplicate') return reply({ message: 'This preview was already submitted.' }, 409);
    if (reservation === 'limit') return reply({ message: 'The monthly AI explanation budget is full.' }, 429);

    const { explanation, charged } = await requestExplanation(config.key, input);
    settleExplanation(config.ledger, confirmation.id, charged);
    return reply({ explanation }, 200);
  } catch {
    return reply({ message: 'The explanation could not be confirmed. Reload the report for a new preview.' }, 503);
  }
}
