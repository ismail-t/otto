'use client';

import { useActionState } from 'react';
import { Button } from '@/components/ui/button';
import { Label, Select } from '@/components/ui/input';
import { saveLinearTeamAction, type TeamState } from '../actions';

export function TeamForm({
  slug,
  id,
  teams,
  teamId,
}: {
  slug: string;
  id: string;
  teams: { id: string; key: string; name: string }[];
  teamId: string | null;
}) {
  const [state, action, pending] = useActionState<TeamState, FormData>(
    saveLinearTeamAction.bind(null, slug, id),
    { status: 'idle' },
  );
  return (
    <form action={action} className="mt-4 space-y-1.5">
      <Label htmlFor="team">Team for new issues</Label>
      <div className="flex flex-wrap items-center gap-3">
        <Select id="team" name="team" defaultValue={teamId ?? ''} aria-describedby="team-help">
          <option value="">Choose a team</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.key})
            </option>
          ))}
        </Select>
        <Button type="submit" disabled={pending}>
          {pending ? 'Saving…' : 'Save team'}
        </Button>
        <span aria-live="polite" className="text-sm">
          {state.status === 'saved' && (
            <span className="text-accent-text">
              Saved.
              {state.sent
                ? ` Sending ${state.sent} waiting ${state.sent === 1 ? 'item' : 'items'} of feedback.`
                : ''}
            </span>
          )}
          {state.status === 'error' && <span className="text-err-fg">{state.message}</span>}
        </span>
      </div>
      <p id="team-help" className="text-xs text-muted">
        Issues land in the team&rsquo;s Triage. Feedback waits here until a team is chosen.
      </p>
    </form>
  );
}
