import { NextResponse, type NextRequest } from 'next/server';
import { createDashboardClient, dashboardConfig, isSessionCookie } from './lib/supabase';

export async function proxy(request: NextRequest) {
  const config = dashboardConfig();
  let response = NextResponse.next({ request });
  if (request.method === 'GET' && config && request.cookies.getAll().some(({ name }) => isSessionCookie(name))) {
    const client = createDashboardClient(config, {
      getAll: () => request.cookies.getAll().filter(({ name }) => isSessionCookie(name)),
      setAll: (updates, headers) => {
        for (const { name, value } of updates) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of updates) response.cookies.set(name, value, options);
        for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
      },
    });
    // Refresh the cookie before rendering. The page still verifies the user and owner.
    await client.auth.getClaims();
  }
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export const config = { matcher: '/' };
