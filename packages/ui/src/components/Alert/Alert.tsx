'use client';

import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { cx } from '../cx.ts';

export type AlertSeverity = 'info' | 'success' | 'warning' | 'error';

export interface AlertProps extends Omit<ComponentPropsWithoutRef<'div'>, 'title'> {
  severity: AlertSeverity;
  /** The machine code of a refusal, printed under the message. Leave it out where it helps nobody (success, warnings). */
  code?: string;
  title: ReactNode;
  children?: ReactNode;
}

const borderClasses: Record<AlertSeverity, string> = {
  info: 'border-l-info',
  success: 'border-l-success',
  warning: 'border-l-warning',
  error: 'border-l-danger',
};

const titleClasses: Record<AlertSeverity, string> = {
  info: 'text-info',
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-danger-fg',
};

export function Alert({ severity, code, title, children, className, ...divProps }: AlertProps) {
  const role = severity === 'error' || severity === 'warning' ? 'alert' : 'status';

  return (
    <div
      {...divProps}
      role={role}
      className={cx(
        'rounded-lg border border-border border-l-4 bg-surface p-4',
        borderClasses[severity],
        className,
      )}
    >
      <div className={cx('font-semibold text-body', titleClasses[severity])}>{title}</div>
      {children !== undefined && children !== null ? (
        <div className="mt-1 text-body text-fg-muted">{children}</div>
      ) : null}
      {code !== undefined ? <code className="mt-2 block font-mono text-label text-fg-muted">{code}</code> : null}
    </div>
  );
}
