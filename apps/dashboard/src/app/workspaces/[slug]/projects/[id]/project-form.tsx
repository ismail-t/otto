'use client';

import { type ReactNode, useActionState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Label, Select, Textarea } from '@/components/ui/input';
import { type FormState, saveProjectAction } from '../actions';

interface Values {
  name: string;
  allowedDomains: string;
  maskSelectors: string;
  screenshots: boolean;
  displayName: string;
  brandColor: string;
  launcherLabel: string;
  launcherPosition: string;
  launcherHidden: boolean;
  followups: boolean;
}

export function ProjectForm({ slug, id, values }: { slug: string; id: string; values: Values }) {
  const [state, action, pending] = useActionState<FormState, FormData>(
    saveProjectAction.bind(null, slug, id),
    { status: 'idle' },
  );
  const err = state.errors ?? {};
  // After an error, show what was typed rather than the saved values.
  const v = { ...values, ...(state.values as Partial<Values> | undefined) };

  return (
    <form action={action} className="space-y-6" noValidate>
      <Group title="Basics">
        <Field id="name" label="Project name" hint="Only your team sees this." error={err.name}>
          <Input
            id="name"
            name="name"
            defaultValue={v.name}
            required
            maxLength={80}
            {...invalid('name', err)}
          />
        </Field>
        <Field
          id="allowedDomains"
          label="Allowed web addresses"
          hint="One per line. Feedback is only accepted from these sites. Use https://*.example.com for all subdomains."
          error={err.allowedDomains}
        >
          <Textarea
            id="allowedDomains"
            name="allowedDomains"
            defaultValue={v.allowedDomains}
            rows={4}
            placeholder={'https://app.example.com\nhttps://*.example.com'}
            className="font-mono text-sm"
            spellCheck={false}
            {...invalid('allowedDomains', err)}
          />
        </Field>
      </Group>

      <Group title="Privacy">
        <label className="flex items-start gap-2.5">
          <input
            type="checkbox"
            name="screenshots"
            defaultChecked={v.screenshots}
            className="mt-1 size-4 accent-accent"
          />
          <span>
            <span className="font-semibold">Take screenshots</span>
            <span className="block text-sm text-muted">
              Hidden areas below are blacked out before a screenshot leaves the person&rsquo;s
              browser. Typed text and passwords are never captured either way.
            </span>
          </span>
        </label>
        <Field
          id="maskSelectors"
          label="Hide these parts of the page"
          hint="CSS selectors, one per line, for example .account-balance. Anything marked data-private is always hidden."
          error={err.maskSelectors}
        >
          <Textarea
            id="maskSelectors"
            name="maskSelectors"
            defaultValue={v.maskSelectors}
            rows={3}
            className="font-mono text-sm"
            spellCheck={false}
            {...invalid('maskSelectors', err)}
          />
        </Field>
      </Group>

      <Group title="Follow-up questions">
        <label className="flex items-start gap-2.5">
          <input
            type="checkbox"
            name="followups"
            defaultChecked={v.followups}
            className="mt-1 size-4 accent-accent"
          />
          <span>
            <span className="font-semibold">Ask when feedback is vague</span>
            <span className="block text-sm text-muted">
              Before sending, Otto&rsquo;s AI can ask up to two short questions, such as what the
              person expected to happen. People can skip them. Uses a little of the
              workspace&rsquo;s AI budget.
            </span>
          </span>
        </label>
      </Group>

      <Group title="Look">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="displayName"
            label="Name shown in the widget"
            hint="For example the client's product name. Defaults to the project name."
          >
            <Input
              id="displayName"
              name="displayName"
              defaultValue={v.displayName}
              maxLength={60}
            />
          </Field>
          <Field
            id="brandColor"
            label="Brand colour"
            hint="Hex, like #17785A. Otto adjusts it if the contrast is too low."
            error={err.brandColor}
          >
            <Input
              id="brandColor"
              name="brandColor"
              defaultValue={v.brandColor}
              placeholder="#17785A"
              className="font-mono"
              maxLength={7}
              {...invalid('brandColor', err)}
            />
          </Field>
          <Field id="launcherLabel" label="Button label" hint="Defaults to “Feedback”.">
            <Input
              id="launcherLabel"
              name="launcherLabel"
              defaultValue={v.launcherLabel}
              maxLength={30}
            />
          </Field>
          <Field id="launcherPosition" label="Button position">
            <Select
              id="launcherPosition"
              name="launcherPosition"
              defaultValue={v.launcherPosition}
              className="w-full"
            >
              <option value="bottom-right">Bottom right</option>
              <option value="bottom-left">Bottom left</option>
            </Select>
          </Field>
        </div>
        <label className="flex items-start gap-2.5">
          <input
            type="checkbox"
            name="launcherHidden"
            defaultChecked={v.launcherHidden}
            className="mt-1 size-4 accent-accent"
          />
          <span>
            <span className="font-semibold">Hide the button</span>
            <span className="block text-sm text-muted">
              The site opens Otto itself, from its own link or menu, with{' '}
              <code className="font-mono text-xs">Otto.open()</code>.
            </span>
          </span>
        </label>
      </Group>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Saving…' : 'Save changes'}
        </Button>
        <p aria-live="polite" className="text-sm">
          {state.status === 'saved' && (
            <span className="text-accent-text">
              Saved. Live sites pick this up within a minute.
            </span>
          )}
          {state.status === 'error' && (
            <span className="text-err-fg">{err.form ?? 'Check the highlighted fields.'}</span>
          )}
        </p>
      </div>
    </form>
  );
}

function invalid(name: string, errors: Record<string, string>) {
  return errors[name]
    ? { 'aria-invalid': true as const, 'aria-describedby': `${name}-error` }
    : { 'aria-describedby': `${name}-hint` };
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0 rounded-xl border border-line bg-panel p-5">
      {/* Floated so the legend sits inside the box, not on its border. */}
      <legend className="float-left mb-4 w-full text-lg font-strong">{title}</legend>
      <div className="clear-both space-y-4">{children}</div>
    </fieldset>
  );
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
  hint?: string;
  error?: string;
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
