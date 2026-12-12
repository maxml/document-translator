'use client';

import { useId } from 'react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { cx } from '../cx.ts';

export interface PanelProps extends Omit<ComponentPropsWithoutRef<'section'>, 'title'> {
  title?: ReactNode;
}

export function Panel({ title, className, children, ...rest }: PanelProps) {
  const titleId = useId();
  return (
    <section
      {...rest}
      aria-labelledby={title ? titleId : undefined}
      className={cx('flex flex-col gap-4 rounded-lg border border-border bg-surface p-6', className)}
    >
      {title ? (
        <h2 id={titleId} className="font-display text-body font-semibold text-fg">
          {title}
        </h2>
      ) : null}
      {children}
    </section>
  );
}
