'use client';

import type { CoreFrictionKind } from '@otto/types';
import {
  type FormEvent,
  type ReactNode,
  startTransition,
  useActionState,
  useId,
  useTransition,
} from 'react';
import { Button } from '@/components/ui/button';
import { Input, Label, Textarea } from '@/components/ui/input';
import type { PromptLimits, Rule } from '@/server/prompts';
import {
  archiveRuleAction,
  type PromptFormState,
  savePromptLimitsAction,
  saveRuleAction,
} from './actions';

export const SIGNALS: { kind: CoreFrictionKind; label: string; hint: string }[] = [
  { kind: 'rage_click', label: 'Rage clicks', hint: 'Three quick clicks on the same thing' },
  { kind: 'repeated_error', label: 'Repeated errors', hint: 'The same error twice in 30 seconds' },
  {
    kind: 'failed_request_after_action',
    label: 'Failed actions',
    hint: 'A request fails within 2 seconds of a click',
  },
];

/**
 * Submits without React's form reset, so what was typed stays when the
 * server finds a mistake.
 */
function useForm(action: (form: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => action(data));
  };
}

function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-sm text-err-fg">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-hint`} className="text-xs text-muted">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

const described = (id: string, error?: string) => ({
  'aria-invalid': error ? true : undefined,
  'aria-describedby': error ? `${id}-error` : `${id}-hint`,
});

function Status({ state, saved = 'Saved.' }: { state: PromptFormState; saved?: string }) {
  return (
    <p aria-live="polite" className="text-sm">
      {state.status === 'saved' && <span className="text-accent-text">{saved}</span>}
      {state.status === 'error' && (
        <span className="text-err-fg">{state.message ?? 'Check the highlighted fields.'}</span>
      )}
    </p>
  );
}

export function LimitsForm({
  slug,
  projectId,
  limits,
}: {
  slug: string;
  projectId: string;
  limits: PromptLimits;
}) {
  const [state, action, pending] = useActionState<PromptFormState, FormData>(
    savePromptLimitsAction.bind(null, slug, projectId),
    { status: 'idle' },
  );
  const err = state.errors ?? {};
  return (
    <form onSubmit={useForm(action)} className="space-y-5" noValidate>
      <label className="flex items-start gap-2.5">
        <input
          type="checkbox"
          name="enabled"
          defaultChecked={limits.enabled}
          className="mt-1 size-4 accent-accent"
        />
        <span>
          <span className="font-semibold">Ask people when they seem stuck</span>
          <span className="block text-sm text-muted">
            Shows a small note near the problem, using the rules below. Off by default.
          </span>
        </span>
      </label>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          id="maxPerSession"
          label="Most per visit"
          hint="Prompts one person sees in one visit."
          error={err.maxPerSession}
        >
          <Input
            id="maxPerSession"
            name="maxPerSession"
            type="number"
            min={1}
            max={5}
            defaultValue={limits.maxPerSession}
            {...described('maxPerSession', err.maxPerSession)}
          />
        </Field>
        <Field
          id="maxPerUserDays"
          label="Days between prompts"
          hint="For the same person."
          error={err.maxPerUserDays}
        >
          <Input
            id="maxPerUserDays"
            name="maxPerUserDays"
            type="number"
            min={0}
            max={90}
            defaultValue={limits.maxPerUserDays}
            {...described('maxPerUserDays', err.maxPerUserDays)}
          />
        </Field>
        <Field
          id="dismissCooldownDays"
          label="Days after “Not now”"
          hint="Before asking that person again."
          error={err.dismissCooldownDays}
        >
          <Input
            id="dismissCooldownDays"
            name="dismissCooldownDays"
            type="number"
            min={0}
            max={365}
            defaultValue={limits.dismissCooldownDays}
            {...described('dismissCooldownDays', err.dismissCooldownDays)}
          />
        </Field>
      </div>
      <Field
        id="urlBlocklist"
        label="Never ask on these pages"
        hint="One pattern per line. * matches anything; /checkout* matches the path on any site."
        error={err.urlBlocklist}
      >
        <Textarea
          id="urlBlocklist"
          name="urlBlocklist"
          rows={3}
          defaultValue={limits.urlBlocklist.join('\n')}
          className="font-mono text-sm"
          spellCheck={false}
          {...described('urlBlocklist', err.urlBlocklist)}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Saving…' : 'Save'}
        </Button>
        <Status state={state} saved="Saved. Live sites pick this up within a minute." />
      </div>
    </form>
  );
}

export function RuleForm({
  slug,
  projectId,
  rule,
  preview,
}: {
  slug: string;
  projectId: string;
  rule?: Rule;
  preview?: ReactNode;
}) {
  const [state, action, pending] = useActionState<PromptFormState, FormData>(
    saveRuleAction.bind(null, slug, projectId, rule?.id ?? null),
    { status: 'idle' },
  );
  const [archiving, startArchive] = useTransition();
  const err = state.errors ?? {};
  const p = useId();
  const id = (name: string) => `${p}-${name}`;
  return (
    <form onSubmit={useForm(action)} className="space-y-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={id('name')} label="Rule name" hint="Only your team sees this." error={err.name}>
          <Input
            id={id('name')}
            name="name"
            defaultValue={rule?.name ?? ''}
            maxLength={80}
            {...described(id('name'), err.name)}
          />
        </Field>
        <Field
          id={id('question')}
          label="What the note asks"
          hint="Defaults to “Something not working here?”"
          error={err.question}
        >
          <Input
            id={id('question')}
            name="question"
            defaultValue={rule?.question ?? ''}
            placeholder="Something not working here?"
            maxLength={120}
            {...described(id('question'), err.question)}
          />
        </Field>
      </div>

      <fieldset className="space-y-2" aria-describedby={err.kinds ? id('kinds-error') : undefined}>
        <legend className="text-sm font-semibold">When someone hits</legend>
        {SIGNALS.map((s) => (
          <label key={s.kind} className="flex items-start gap-2.5">
            <input
              type="checkbox"
              name="kinds"
              value={s.kind}
              defaultChecked={rule ? rule.kinds.includes(s.kind) : true}
              className="mt-1 size-4 accent-accent"
            />
            <span>
              <span className="font-semibold">{s.label}</span>
              <span className="block text-sm text-muted">{s.hint}</span>
            </span>
          </label>
        ))}
        {err.kinds && (
          <p id={id('kinds-error')} className="text-sm text-err-fg">
            {err.kinds}
          </p>
        )}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id={id('include')}
          label="Only on these pages"
          hint="One pattern per line, like /reports*. Empty means every page."
          error={err.include}
        >
          <Textarea
            id={id('include')}
            name="include"
            rows={2}
            defaultValue={rule?.include.join('\n') ?? ''}
            className="font-mono text-sm"
            spellCheck={false}
            {...described(id('include'), err.include)}
          />
        </Field>
        <Field
          id={id('exclude')}
          label="Not on these pages"
          hint="One pattern per line."
          error={err.exclude}
        >
          <Textarea
            id={id('exclude')}
            name="exclude"
            rows={2}
            defaultValue={rule?.exclude.join('\n') ?? ''}
            className="font-mono text-sm"
            spellCheck={false}
            {...described(id('exclude'), err.exclude)}
          />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          id={id('samplePercent')}
          label="Ask this share of people (%)"
          hint="100 asks everyone who matches."
          error={err.samplePercent}
        >
          <Input
            id={id('samplePercent')}
            name="samplePercent"
            type="number"
            min={1}
            max={100}
            defaultValue={Math.round((rule?.sampleRate ?? 1) * 100)}
            {...described(id('samplePercent'), err.samplePercent)}
          />
        </Field>
        <Field
          id={id('delaySeconds')}
          label="Wait first (seconds)"
          hint="0 shows the note straight away."
          error={err.delaySeconds}
        >
          <Input
            id={id('delaySeconds')}
            name="delaySeconds"
            type="number"
            min={0}
            max={60}
            defaultValue={Math.round((rule?.delayMs ?? 0) / 1000)}
            {...described(id('delaySeconds'), err.delaySeconds)}
          />
        </Field>
        <Field
          id={id('plans')}
          label="Only these account plans"
          hint="Comma separated, from identify(). Empty means everyone."
        >
          <Input
            id={id('plans')}
            name="plans"
            defaultValue={rule?.plans.join(', ') ?? ''}
            aria-describedby={id('plans-hint')}
          />
        </Field>
      </div>

      <label className="flex items-center gap-2.5">
        <input
          type="checkbox"
          name="active"
          defaultChecked={rule?.active ?? true}
          className="size-4 accent-accent"
        />
        <span className="font-semibold">Rule is on</span>
      </label>

      {preview}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Saving…' : rule ? 'Save rule' : 'Add rule'}
        </Button>
        {rule && (
          <Button
            type="button"
            disabled={archiving}
            onClick={() => startArchive(() => archiveRuleAction(slug, projectId, rule.id))}
          >
            {archiving ? 'Removing…' : 'Remove rule'}
          </Button>
        )}
        <Status state={state} saved={rule ? 'Saved.' : 'Rule added.'} />
      </div>
    </form>
  );
}
