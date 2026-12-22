'use client';

import { useActionState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { createProjectAction, type FormState } from './actions';

export function NewProjectForm({ slug }: { slug: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(
    createProjectAction.bind(null, slug),
    { status: 'idle' },
  );
  const error = state.errors?.name;
  return (
    <form action={action} className="mt-3 flex flex-wrap items-end gap-3" noValidate>
      <div className="min-w-[240px] flex-1 space-y-1.5">
        <Label htmlFor="project-name">Name</Label>
        <Input
          id="project-name"
          name="name"
          required
          maxLength={80}
          placeholder="Client website"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'project-name-error' : undefined}
        />
      </div>
      <Button type="submit" variant="primary" disabled={pending}>
        {pending ? 'Adding…' : 'Add project'}
      </Button>
      {error && (
        <p id="project-name-error" role="alert" className="w-full text-sm text-err-fg">
          {error}
        </p>
      )}
    </form>
  );
}
