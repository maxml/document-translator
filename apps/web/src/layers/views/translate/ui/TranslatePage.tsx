'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Stack, Text } from '@document-translator/ui';
import { RequireSession, useSession } from '@/layers/features/auth';
import { RecentJobs, TranslateForm } from '@/layers/features/translate';
import { currentAccount } from '@/layers/shared/api';
import { forgetOtherAccounts, paths, rememberJob, rememberLanguages } from '@/layers/shared/lib';
import { AppFrame } from '@/layers/widgets/app-frame';

function Translator() {
  const router = useRouter();
  const { session } = useSession();
  const accountId = session.status === 'signed-in' ? session.accountId : undefined;
  // A session can end without a sign out; whoever signs in next must not inherit the previous person's list.
  useEffect(() => {
    if (accountId !== undefined) void forgetOtherAccounts(accountId);
  }, [accountId]);
  return (
    <Stack gap="large">
      <Text variant="title">Translate a document</Text>
      <Text variant="muted">
        Choose a file, the language it is written in and the language you want. The job keeps its own page, so you can
        close this one and come back to it.
      </Text>
      <TranslateForm
        onCreated={(id, request) => {
          // The server holds the job; this browser keeps only a pointer to it and the last pair, in IndexedDB. The
          // owner is asked of the API now (the cookie decides), never taken from a cache another tab may have outdated.
          const remember = currentAccount()
            .then(({ accountId: owner }) =>
              Promise.all([
                rememberJob({ id, accountId: owner, ...request, createdAt: Date.now() }),
                rememberLanguages({ sourceLanguage: request.sourceLanguage, targetLanguage: request.targetLanguage }),
              ]),
            )
            .catch(() => undefined);
          void remember.finally(() => router.push(paths.job(id)));
        }}
      />
      {accountId === undefined ? null : <RecentJobs accountId={accountId} />}
    </Stack>
  );
}

export function TranslatePage() {
  return (
    <AppFrame>
      <RequireSession>
        <Translator />
      </RequireSession>
    </AppFrame>
  );
}
