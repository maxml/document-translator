'use client';

import { useId } from 'react';
import type { ComponentPropsWithoutRef } from 'react';
import { cx } from '../cx.ts';

export interface InputProps extends ComponentPropsWithoutRef<'input'> {
  label: string;
  error?: string;
}

export function Input({ label, error, id, className, ...rest }: InputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const errorId = `${inputId}-error`;
  const hasError = Boolean(error);

  return (
    <div className="flex w-full flex-col gap-1">
      <label htmlFor={inputId} className="text-label font-medium text-fg-muted">
        {label}
      </label>
      <input
        {...rest}
        id={inputId}
        aria-invalid={hasError ? true : undefined}
        aria-describedby={hasError ? errorId : undefined}
        className={cx(
          'w-full rounded-md border bg-surface px-3 py-2 font-body text-body text-fg placeholder:text-fg-muted autofill:shadow-[inset_0_0_0_1000px_var(--color-surface)] autofill:[-webkit-text-fill-color:var(--color-fg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50',
          hasError ? 'border-danger' : 'border-border',
          className,
        )}
      />
      {hasError && (
        <p id={errorId} className="text-label text-danger-fg">
          {error}
        </p>
      )}
    </div>
  );
}
