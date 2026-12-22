'use client';

import { useActionState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { requestSignInLink, type SignInState } from './actions';

export function SignInForm({ devHint, linkError }: { devHint: boolean; linkError: boolean }) {
  const [state, action, pending] = useActionState<SignInState, FormData>(requestSignInLink, {
    status: 'idle',
  });

  if (state.status === 'sent') {
    return (
      <div role="status" className="space-y-2">
        <h2 className="text-lg font-strong">Check your email</h2>
        <p className="text-muted">
          We sent a sign-in link to <span className="font-semibold text-fg">{state.email}</span>. It
          works once, for 15 minutes.
        </p>
        {devHint && (
          <p className="rounded-lg bg-tint px-3 py-2 text-sm text-muted">
            Development: no email is sent yet. The link is printed in the dashboard&rsquo;s
            terminal.
          </p>
        )}
      </div>
    );
  }

  const error =
    state.status === 'error'
      ? state.message
      : linkError
        ? 'That link has expired or was already used. Ask for a new one.'
        : undefined;

  return (
    <form action={action} className="space-y-4" noValidate>
      <div className="space-y-1.5">
        <Label htmlFor="email">Work email</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={state.email}
          placeholder="name@aux.co.za"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'email-error' : undefined}
        />
        {error && (
          <p id="email-error" role="alert" className="text-sm text-err-fg">
            {error}
          </p>
        )}
      </div>
      <Button type="submit" variant="primary" className="w-full" disabled={pending}>
        {pending ? 'Sending…' : 'Email me a sign-in link'}
      </Button>
    </form>
  );
}
