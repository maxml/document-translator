'use client';

import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Button, Stack, Text } from '@document-translator/ui';
import { paths } from '@/layers/shared/lib';
import { FailureAlert } from '@/layers/shared/ui';
import { useSession } from '../model/useSession';

/** Shows its children to a signed in person; anyone else is sent to sign in and brought back afterwards. */
export function RequireSession({ children }: { children: ReactNode }) {
  const { session, retry } = useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (session.status === 'signed-out') {
      router.replace(`${paths.signIn}?next=${encodeURIComponent(pathname ?? paths.home)}`);
    }
  }, [session.status, router, pathname]);

  if (session.status === 'signed-in') return <>{children}</>;
  if (session.status === 'unreachable' || session.status === 'failed') {
    return (
      <Stack>
        <FailureAlert error={session.error} />
        <Button variant="secondary" onClick={retry}>
          Try again
        </Button>
      </Stack>
    );
  }
  return <Text variant="muted">Checking your session...</Text>;
}
