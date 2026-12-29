import 'server-only';

import { cookies } from 'next/headers';
import { createDashboardClient, dashboardConfig, isSessionCookie } from './supabase';
import type { MoneyRemote } from './money-sync';

export async function dashboardClient(writable: boolean) {
  const config = dashboardConfig();
  if (!config) return null;
  const store = await cookies();
  return createDashboardClient(config, {
    getAll: () => store.getAll().filter(({ name }) => isSessionCookie(name)),
    setAll: (updates) => {
      if (!writable) return;
      for (const { name, value, options } of updates) store.set(name, value, options);
    },
  });
}

type Client = NonNullable<Awaited<ReturnType<typeof dashboardClient>>>;

export async function verifyOwner(client: Client) {
  const session = await client.auth.getUser();
  if (session.error) {
    return session.error.name === 'AuthSessionMissingError' ||
      session.error.status === 401 || session.error.status === 403
      ? 'signed-out' : 'unavailable';
  }
  if (!session.data.user) return 'signed-out';
  const { data, error } = await client.rpc('kengy_is_sync_owner');
  if (error || typeof data !== 'boolean') return 'unavailable';
  return data ? 'owner' : 'denied';
}

export function moneyRemote(client: Client): MoneyRemote {
  return {
    async read() {
      const { data, error } = await client.from('kengy_sync_sections')
        .select('revision,payload').eq('section', 'money').maybeSingle();
      if (error) throw new Error('Could not read Money.');
      return data;
    },
    async receipt(id) {
      const { data, error } = await client.rpc('kengy_money_operation_receipt', { p_operation_id: id });
      if (error) throw new Error('Could not verify the save receipt.');
      return data;
    },
    async push(revision, id, payload) {
      const { data, error } = await client.rpc('kengy_push_section', {
        p_section: 'money', p_base_revision: revision, p_operation_id: id, p_payload: payload,
      });
      if (error) throw new Error('Could not save Money.');
      return data;
    },
  };
}
