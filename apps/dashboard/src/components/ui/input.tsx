import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const field =
  'h-9 w-full rounded-md border border-field-line bg-field px-3 text-base text-fg placeholder:text-muted disabled:opacity-50 aria-invalid:border-err-fg';

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input className={cn(field, className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea className={cn(field, 'h-auto min-h-20 py-2', className)} {...props} />;
}

/** A native select: accessible and keyboard-friendly out of the box. */
export function Select({ className, ...props }: ComponentProps<'select'>) {
  // pr-9 last: room for the chevron whatever padding the caller sets.
  return (
    <select
      className={cn(field, 'select-chevron w-auto cursor-pointer', className, 'pr-9')}
      {...props}
    />
  );
}

export function Label({ className, ...props }: ComponentProps<'label'>) {
  // biome-ignore lint/a11y/noLabelWithoutControl: callers pass htmlFor or wrap the control.
  return <label className={cn('text-sm font-semibold text-fg', className)} {...props} />;
}
