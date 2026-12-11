'use client';

import { useId } from 'react';
import type { ComponentPropsWithoutRef } from 'react';
import { cx } from '../cx.ts';

export interface SelectProps extends ComponentPropsWithoutRef<'select'> {
  label: string;
  options: { value: string; label: string }[];
  error?: string;
}

export function Select({
  label,
  options,
  error,
  id,
  className,
  ...rest
}: SelectProps) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  const errorId = `${selectId}-error`;
  const hasError = Boolean(error);

  return (
    <div className="flex w-full flex-col gap-1">
      <label htmlFor={selectId} className="text-label font-medium text-fg-muted">
        {label}
      </label>
      <select
        {...rest}
        id={selectId}
        aria-invalid={hasError ? true : undefined}
        aria-describedby={hasError ? errorId : undefined}
        className={cx(
          'w-full rounded-md border bg-surface px-3 py-2 font-body text-body text-fg placeholder:text-fg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50',
          hasError ? 'border-danger' : 'border-border',
          className,
        )}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {hasError && (
        <p id={errorId} className="text-label text-danger-fg">
          {error}
        </p>
      )}
    </div>
  );
}
