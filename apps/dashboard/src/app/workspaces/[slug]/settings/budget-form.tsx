'use client';

import { useActionState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { type BudgetState, saveBudgetAction } from './actions';

export function BudgetForm({ slug, budget }: { slug: string; budget: number }) {
  const [state, action, pending] = useActionState<BudgetState, FormData>(
    saveBudgetAction.bind(null, slug),
    { status: 'idle' },
  );
  const error = state.status === 'error' ? state.message : undefined;
  return (
    <form action={action} className="mt-4 space-y-1.5" noValidate>
      <Label htmlFor="budget">Monthly limit, in tokens</Label>
      <div className="flex flex-wrap items-center gap-3">
        <Input
          id="budget"
          name="budget"
          inputMode="numeric"
          defaultValue={state.value ?? String(budget)}
          className="w-48 tabular-nums"
          aria-invalid={error ? true : undefined}
          aria-describedby="budget-help"
        />
        <Button type="submit" disabled={pending}>
          {pending ? 'Saving…' : 'Save limit'}
        </Button>
        <span aria-live="polite" className="text-sm">
          {state.status === 'saved' && <span className="text-accent-text">Saved.</span>}
          {error && <span className="text-err-fg">{error}</span>}
        </span>
      </div>
      <p id="budget-help" className="text-xs text-muted">
        When the limit is reached, Otto stops calling the AI until the 1st of next month (UTC).
        Reports still arrive and are marked &ldquo;Needs triage&rdquo;. Set 0 to switch the AI off.
      </p>
    </form>
  );
}
