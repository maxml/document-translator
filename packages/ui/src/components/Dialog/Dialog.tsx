'use client';

import { useId } from 'react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { cx } from '../cx.ts';

type DialogProps = ComponentPropsWithoutRef<'div'> & {
  open: boolean;
  title: string;
  tone?: 'default' | 'destructive';
  onClose?: () => void;
  actions?: ReactNode;
  children?: ReactNode;
};

export function Dialog({
  open,
  title,
  tone = 'default',
  onClose,
  actions,
  children,
  className,
  onKeyDown,
  ...props
}: DialogProps) {
  const titleId = useId();

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-header/80 p-4">
      <div
        {...props}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cx(
          'w-full max-w-md bg-surface text-fg rounded-lg border p-6',
          tone === 'destructive' ? 'border-danger' : 'border-border',
          className,
        )}
        onKeyDown={(event) => {
          onKeyDown?.(event);

          if (event.key === 'Escape') {
            onClose?.();
          }
        }}
      >
        <h2
          id={titleId}
          className={cx(
            'font-display text-body font-semibold',
            tone === 'destructive' ? 'text-danger-fg' : 'text-fg',
          )}
        >
          {title}
        </h2>
        <div className="mt-3 text-body text-fg-muted">{children}</div>
        {actions != null && (
          <div className="mt-6 flex justify-end gap-3">{actions}</div>
        )}
      </div>
    </div>
  );
}
