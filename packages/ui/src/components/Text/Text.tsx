'use client';

import type { ComponentPropsWithoutRef } from 'react';
import { cx } from '../cx.ts';

export type TextVariant = 'title' | 'body' | 'muted' | 'mono';

export interface TextProps extends ComponentPropsWithoutRef<'p'> {
  variant?: TextVariant;
}

const variantClasses: Record<TextVariant, string> = {
  title: 'font-display text-h2 font-medium text-fg',
  body: 'text-body text-fg',
  muted: 'text-label text-fg-muted',
  mono: 'font-mono text-label text-fg-muted break-all',
};

// A title is the heading of its page; every other variant is a paragraph.
export function Text({ variant = 'body', className, ...rest }: TextProps) {
  const classes = cx(variantClasses[variant], className);
  if (variant === 'title') {
    return <h1 {...(rest as ComponentPropsWithoutRef<'h1'>)} className={classes} />;
  }
  return <p {...rest} className={classes} />;
}
