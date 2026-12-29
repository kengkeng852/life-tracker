'use client';

import { useActionState } from 'react';
import { signIn } from './actions';

export function SignIn() {
  const [error, submit, pending] = useActionState(signIn, '');
  return (
    <form action={submit} className="stack">
      <label>Email<input autoComplete="username" name="email" type="email" required /></label>
      <label>Password<input autoComplete="current-password" name="password" type="password" required /></label>
      {error && <p role="alert" className="notice">{error}</p>}
      <button className="primary" disabled={pending}>{pending ? 'Signing in…' : 'Sign in'}</button>
    </form>
  );
}
