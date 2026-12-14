'use client';

import type { ComponentPropsWithoutRef } from 'react';
import { cx } from '../cx.ts';

export interface ButtonProps extends ComponentPropsWithoutRef<'button'> {
  variant?: 'primary' | 'secondary';
  loading?: boolean;
}

export function Button({
  variant = 'primary',
  loading = false,
  disabled,
  className,
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  const isDisabled = Boolean(disabled || loading);

  return (
    <button
      {...rest}
      type={type}
      disabled={isDisabled}
      aria-busy={loading ? true : undefined}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-pill px-4 py-2 font-body text-button font-semibold tracking-button transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
        variant === 'primary'
          ? 'bg-accent text-accent-fg'
          : 'border border-border bg-overlay text-fg',
        isDisabled && 'cursor-not-allowed opacity-50',
        className,
      )}
    >
      {loading && (
        <span
          aria-hidden="true"
          className="h-4 w-4 animate-spin rounded-pill border border-current border-t-current/30"
        />
      )}
      {children}
    </button>
  );
}
