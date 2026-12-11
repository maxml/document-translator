'use client';

import type { ComponentPropsWithoutRef } from 'react';
import { cx } from '../cx.ts';

export type ProgressBarStatus = 'active' | 'complete' | 'failed';

export interface ProgressBarProps extends ComponentPropsWithoutRef<'div'> {
  label: string;
  value: number;
  status?: ProgressBarStatus;
}

const fillClasses: Record<ProgressBarStatus, string> = {
  active: 'bg-accent',
  complete: 'bg-success',
  failed: 'bg-danger-fg',
};

export function ProgressBar({
  label,
  value,
  status = 'active',
  className,
  ...divProps
}: ProgressBarProps) {
  const clamped = Math.round(Math.min(100, Math.max(0, value)));

  return (
    <div {...divProps} className={cx('w-full', className)}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-label text-fg">{label}</span>
        <span className="text-label text-fg-muted">{clamped}%</span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
        className="h-2 w-full overflow-hidden rounded-pill bg-overlay"
      >
        <div
          className={cx('h-full rounded-pill', fillClasses[status])}
          style={{ width: `${clamped}%` }}
        />
      </div>
      {status === 'failed' ? (
        <span className="mt-1 block text-label text-danger-fg">Failed</span>
      ) : null}
      {status === 'complete' ? (
        <span className="mt-1 block text-label text-fg-muted">Done</span>
      ) : null}
    </div>
  );
}
