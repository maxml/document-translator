'use client';

import type { ComponentPropsWithoutRef } from 'react';
import { brandName } from '../../brand.ts';
import { cx } from '../cx.ts';

type BrandNameProps = ComponentPropsWithoutRef<'span'>;

export function BrandName({ className, ...props }: BrandNameProps) {
  return (
    <span
      {...props}
      className={cx(
        'font-display font-medium uppercase tracking-label text-label text-fg',
        className,
      )}
    >
      {brandName}
    </span>
  );
}
