'use client';

import type { ComponentPropsWithoutRef } from 'react';
import { affiliationNotice } from '../../brand.ts';
import { cx } from '../cx.ts';

type FooterProps = ComponentPropsWithoutRef<'footer'>;

export function Footer({ className, ...props }: FooterProps) {
  return (
    <footer {...props} className={cx('bg-header px-10 py-6', className)}>
      <p className="text-label text-fg-muted">{affiliationNotice}</p>
    </footer>
  );
}
