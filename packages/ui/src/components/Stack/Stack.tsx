'use client';

import type { ComponentPropsWithoutRef } from 'react';
import { cx } from '../cx.ts';

export interface StackProps extends ComponentPropsWithoutRef<'div'> {
  /** A row puts its children side by side from the small breakpoint up and stacks them below it. */
  direction?: 'column' | 'row';
  gap?: 'small' | 'medium' | 'large';
  align?: 'start' | 'end' | 'stretch';
}

const gapClasses = { small: 'gap-2', medium: 'gap-4', large: 'gap-8' } as const;
const alignClasses = { start: 'items-start', end: 'items-end', stretch: 'items-stretch' } as const;

export function Stack({
  direction = 'column',
  gap = 'medium',
  align = 'stretch',
  className,
  ...rest
}: StackProps) {
  return (
    <div
      {...rest}
      className={cx(
        'flex',
        direction === 'row' ? 'flex-col sm:flex-row' : 'flex-col',
        gapClasses[gap],
        direction === 'row' && align === 'stretch' ? 'sm:items-start' : alignClasses[align],
        className,
      )}
    />
  );
}
