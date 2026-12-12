'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Stack, Text } from '@document-translator/ui';
import { RequireSession, useSession } from '@/layers/features/auth';
import { RecentJobs, TranslateForm } from '@/layers/features/translate';
import { verifiedOwner } from '@/layers/shared/api';
import { forgetOtherAccounts, paths, rememberJob, rememberLanguages } from '@/layers/shared/lib';
import { AppFrame } from '@/layers/widgets/app-frame';

function Translator() {
  const router = useRouter();
  const { session, confirmed } = useSession();
  // Only an answer no check is waiting to replace is an account: a cached one may be another person's, and what is
  // shown or deleted on its strength would be the wrong account's.
  const accountId = session.status === 'signed-in' && confirmed ? session.accountId : undefined;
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
          // The page moves on at once: nothing here may hold it. The server holds the job; this browser keeps only a
          // pointer to it and the last pair, in IndexedDB, written in the background and only under an account the
          // API proves owns this job (a cache another tab may have outdated proves nothing).
          router.push(paths.job(id));
          void rememberLanguages({ sourceLanguage: request.sourceLanguage, targetLanguage: request.targetLanguage });
          void verifiedOwner(id).then((owner) =>
            owner === undefined ? undefined : rememberJob({ id, accountId: owner, ...request, createdAt: Date.now() }),
          );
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
