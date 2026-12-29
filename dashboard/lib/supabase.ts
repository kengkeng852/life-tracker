import 'server-only';

import { createServerClient, type CookieMethodsServer } from '@supabase/ssr';

export const sessionCookie = 'kengy-dashboard';
export function isSessionCookie(name: string) {
  return name === sessionCookie || /^kengy-dashboard\.\d+$/.test(name);
}

export function dashboardConfig() {
  const url = URL.parse(process.env.SUPABASE_URL ?? '');
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  const local = url?.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (!url || !key?.startsWith('sb_publishable_') ||
    (!local && url.protocol !== 'https:') || url.username || url.password ||
    url.pathname !== '/' || url.search || url.hash) return null;
  return { url: url.origin, key };
}

export function createDashboardClient(config: NonNullable<ReturnType<typeof dashboardConfig>>, cookies: CookieMethodsServer) {
  return createServerClient(config.url, config.key, {
    cookieOptions: {
      name: sessionCookie, path: '/', httpOnly: true, sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
    },
    cookies,
    global: {
      fetch: (input, init) => {
        const timeout = AbortSignal.timeout(12_000);
        const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
        return fetch(input, { ...init, signal, cache: 'no-store' });
      },
    },
  });
}
