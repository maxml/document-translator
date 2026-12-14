'use client';

import type { ReactNode } from 'react';
import { PageShell, TextLink } from '@document-translator/ui';
import { SignOutButton, useSession } from '@/layers/features/auth';
import { paths } from '@/layers/shared/lib';

/** The page chrome of the screens a signed in person uses: the brand, a link to a new translation and sign out. */
export function AppFrame({ children }: { children: ReactNode }) {
  const { session } = useSession();
  return (
    <PageShell
      actions={
        session.status === 'signed-in' ? (
          <>
            <TextLink href={paths.home}>New translation</TextLink>
            <SignOutButton />
          </>
        ) : undefined
      }
    >
      {children}
    </PageShell>
  );
}

/** The page chrome of the sign in and register screens. */
export function GuestFrame({ children }: { children: ReactNode }) {
  return <PageShell>{children}</PageShell>;
}
