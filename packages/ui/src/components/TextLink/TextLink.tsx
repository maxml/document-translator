'use client';

import type { ComponentPropsWithoutRef } from 'react';
import { cx } from '../cx.ts';

export interface TextLinkProps extends ComponentPropsWithoutRef<'a'> {
  /** A button link looks like the primary Button and still navigates. */
  variant?: 'link' | 'button';
}

export function TextLink({ variant = 'link', className, ...rest }: TextLinkProps) {
  return (
    <a
      {...rest}
      className={cx(
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
        variant === 'link'
          ? 'text-body text-fg underline underline-offset-4'
          : 'inline-flex items-center justify-center gap-2 rounded-pill bg-accent px-4 py-2 font-body text-button font-semibold tracking-button text-accent-fg',
        className,
      )}
    />
  );
}
