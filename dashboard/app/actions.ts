'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { dashboardClient } from '../lib/dashboard-server';
import { isSessionCookie } from '../lib/supabase';

export async function signIn(_state: string, form: FormData) {
  const email = form.get('email');
  const password = form.get('password');
  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
    return 'Enter your email and password.';
  }

  try {
    const client = await dashboardClient(true);
    if (!client) return 'The cloud connection needs to be configured.';
    const result = await client.auth.signInWithPassword({ email: email.trim(), password });
    if (result.error || !result.data.session) {
      if (result.error?.status === 400 || result.error?.status === 401) return 'Check your owner email and password.';
      return 'Sign-in is temporarily unavailable. Try again.';
    }
    // The private report checks the newly signed-in user's owner grant.
  } catch {
    return 'Sign-in is temporarily unavailable. Try again.';
  }
  redirect('/');
}

export async function signOut() {
  try {
    const client = await dashboardClient(true);
    await client?.auth.signOut({ scope: 'local' });
  } catch {
    // End the browser session even if Auth is offline.
  }
  const store = await cookies();
  for (const { name } of store.getAll()) {
    if (isSessionCookie(name)) store.delete(name);
  }
  redirect('/');
}
