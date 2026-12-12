'use client';

import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { BrandName } from '../BrandName/BrandName.tsx';
import { Footer } from '../Footer/Footer.tsx';
import { cx } from '../cx.ts';

export interface PageShellProps extends ComponentPropsWithoutRef<'div'> {
  /** Navigation shown at the right of the header, such as a link or a sign out button. */
  actions?: ReactNode;
}

export function PageShell({ actions, className, children, ...rest }: PageShellProps) {
  return (
    <div {...rest} className={cx('flex min-h-screen flex-col', className)}>
      <header className="flex items-center justify-between gap-4 bg-header px-4 py-4 sm:px-10">
        <BrandName />
        {actions ? <nav className="flex items-center gap-4">{actions}</nav> : null}
      </header>
      <main className="mx-auto w-full max-w-(--size-content-max) flex-1 px-4 py-8 sm:px-10">
        {children}
      </main>
      <Footer />
    </div>
  );
}
