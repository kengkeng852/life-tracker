import 'react-native-url-polyfill/auto';
import { createClient } from '@supabase/supabase-js';

import { syncSections, type SyncRemote } from './private-sync';

export type PrivateSyncSession = SyncRemote & { signOut: () => Promise<boolean> };

export class CloudSignInError extends Error {}

const fetchWithTimeout: typeof fetch = async (input, options) => {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const callerSignal = options?.signal;
  if (callerSignal?.aborted) abort();
  callerSignal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 12000);
  try {
    return await fetch(input, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
    callerSignal?.removeEventListener('abort', abort);
  }
};

export async function signInPrivateSync(email: string, password: string): Promise<PrivateSyncSession> {
  const url = new URL(process.env.EXPO_PUBLIC_SUPABASE_URL ?? '');
  const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '10.0.2.2'].includes(url.hostname);
  if (!key?.startsWith('sb_publishable_') || (!local && url.protocol !== 'https:')
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new CloudSignInError('Check the Supabase URL and publishable key.');
  }
  const endpoint = url.origin;
  const client = createClient(endpoint, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: fetchWithTimeout },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session || !data.user) {
    await client.auth.dispose();
    throw new CloudSignInError('Could not sign in. Check your connection and owner credentials.');
  }

  async function signOut() {
    try {
      return !(await client.auth.signOut({ scope: 'local' })).error;
    } finally {
      await client.auth.dispose();
    }
  }

  const owner = await client.rpc('kengy_is_sync_owner');
  if (owner.error || owner.data !== true) {
    await signOut();
    throw new CloudSignInError('Could not verify the sync owner. Check your cloud setup.');
  }

  return {
    endpoint,
    owner: data.user.id,
    signOut,
    async pull(known) {
      const response = await client.rpc('kengy_pull_sections', { p_known: known });
      if (response.error || !Array.isArray(response.data)) throw new Error('Could not read cloud changes.');
      const updates: Awaited<ReturnType<SyncRemote['pull']>> = [];
      const seen = new Set<string>();
      for (const { section, payload, revision } of response.data) {
        if (!syncSections.includes(section) || seen.has(section)
          || !Number.isSafeInteger(revision) || revision < 1 || typeof payload !== 'string') {
          throw new Error('Invalid cloud changes.');
        }
        seen.add(section);
        updates.push({ section, payload, revision });
      }
      return updates;
    },
    async push(section, operation) {
      const response = await client.rpc('kengy_push_section', {
        p_section: section,
        p_base_revision: operation.baseRevision,
        p_operation_id: operation.id,
        p_payload: operation.payload,
      });
      if (response.error) throw new Error('Could not upload changes.');
      return response.data;
    },
  };
}
