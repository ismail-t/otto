'use client';

import { Send } from 'lucide-react';
import { useActionState } from 'react';
import { Button } from '@/components/ui/button';
import { type SendState, sendReportAction } from './actions';

export function SendButton({ slug, submissionId }: { slug: string; submissionId: string }) {
  const [state, action, pending] = useActionState<SendState>(
    sendReportAction.bind(null, slug, submissionId),
    { status: 'idle' },
  );
  return (
    <form action={action} className="mt-3">
      <Button type="submit" size="sm" disabled={pending || state.status === 'queued'}>
        <Send aria-hidden="true" />
        {pending ? 'Sending…' : 'Send to Linear'}
      </Button>
      <p aria-live="polite" className="mt-2 text-sm empty:hidden">
        {state.status === 'queued' && (
          <span className="text-muted">On its way. The link appears here once Linear has it.</span>
        )}
        {state.status === 'error' && <span className="text-err-fg">{state.message}</span>}
      </p>
    </form>
  );
}
