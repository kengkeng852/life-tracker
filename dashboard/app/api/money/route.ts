import { type NextRequest } from 'next/server';
import { dashboardClient, moneyRemote, verifyOwner } from '../../../lib/dashboard-server';
import { addEntry, InvalidMoneyPayload, MoneyConflict, parseEntry } from '../../../lib/money-sync';

function failure(message: string, status: number) {
  return Response.json({ message }, { status });
}

export async function POST(request: NextRequest) {
  const origin = URL.parse(request.headers.get('origin') ?? '');
  if (!origin || origin.host !== request.headers.get('host') ||
    !['https:', 'http:'].includes(origin.protocol) ||
    (request.headers.has('sec-fetch-site') && request.headers.get('sec-fetch-site') !== 'same-origin') ||
    request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return failure('Open the dashboard and try again.', 403);
  }

  try {
    const client = await dashboardClient(true);
    if (!client) return failure('The dashboard connection needs to be configured.', 503);
    const access = await verifyOwner(client);
    if (access === 'signed-out') return failure('Sign in in another tab, then retry this entry.', 401);
    if (access === 'denied') return failure('Saving requires the sync owner account.', 403);
    if (access === 'unavailable') return failure('Cloud sign-in is temporarily unavailable. Try again.', 503);

    let entry;
    try {
      entry = parseEntry(await request.json());
    } catch (error) {
      return failure(error instanceof RangeError ? error.message : 'Check the transaction details.', 400);
    }

    await addEntry(moneyRemote(client), entry);
    return Response.json({ saved: true });
  } catch (error) {
    if (error instanceof InvalidMoneyPayload) return failure(error.message, 409);
    if (error instanceof MoneyConflict) return failure(error.message, 409);
    return failure('The save could not be confirmed. Retry this entry to check or finish saving it.', 503);
  }
}
