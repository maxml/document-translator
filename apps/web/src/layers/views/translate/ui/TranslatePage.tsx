'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Stack, Text } from '@document-translator/ui';
import { RequireSession, useSession } from '@/layers/features/auth';
import { RecentJobs, TranslateForm } from '@/layers/features/translate';
import { verifiedOwner } from '@/layers/shared/api';
import { forgetOtherAccounts, paths, rememberJob, rememberLanguages, storeEpoch } from '@/layers/shared/lib';
import { AppFrame } from '@/layers/widgets/app-frame';

const OWNER_TRIES = 4;
const OWNER_PAUSE_MS = 1000;

/** Remembers the job under the account the API proves owns it, trying again when the proof itself could not be had. */
async function rememberWhenOwned(id: string, request: { fileName: string; sourceLanguage: string; targetLanguage: string }) {
  const epoch = storeEpoch();
  for (let attempt = 1; attempt <= OWNER_TRIES; attempt += 1) {
    const owner = await verifiedOwner(id);
    // The store was wiped (signed out) while the proof was on its way: writing now would bring the file name back.
    if (owner === null || storeEpoch() !== epoch) return;
    if (owner !== undefined) {
      await rememberJob({ id, accountId: owner, ...request, createdAt: Date.now() });
      return;
    }
    if (attempt < OWNER_TRIES) await new Promise((resolve) => setTimeout(resolve, OWNER_PAUSE_MS));
  }
}

function Translator() {
  const router = useRouter();
  const { session, confirmed, checkFailed } = useSession();
  const accountId = session.status === 'signed-in' ? session.accountId : undefined;
  // A session can end without a sign out; whoever signs in next must not inherit the previous person's list. Only an
  // answer that no check is waiting to replace may delete anything: a cached one may be another person's, and a
  // deletion on its strength would remove the account that is really signed in. What is shown needs no such wait:
  // the list shows a file name only for a job the API itself confirms for the cookie.
  const confirmedAccountId = confirmed ? accountId : undefined;
  useEffect(() => {
    if (confirmedAccountId !== undefined) void forgetOtherAccounts(confirmedAccountId);
  }, [confirmedAccountId]);
  return (
    <Stack gap="large">
      <Text variant="title">Translate a document</Text>
      <Text variant="muted">
        Choose a file, the language it is written in and the language you want. The job keeps its own page, so you can
        close this one and come back to it.
      </Text>
      <TranslateForm
        // A different account is a different form: the file the previous person chose is never offered to the next.
        key={accountId ?? 'none'}
        onCreated={(id, request) => {
          // The page moves on at once: nothing here may hold it. The server holds the job; this browser keeps only a
          // pointer to it and the last pair, in IndexedDB, written in the background and only under an account the
          // API proves owns this job (a cache another tab may have outdated proves nothing).
          router.push(paths.job(id));
          void rememberLanguages({ sourceLanguage: request.sourceLanguage, targetLanguage: request.targetLanguage });
          void rememberWhenOwned(id, request);
        }}
      />
      {accountId === undefined || checkFailed ? null : <RecentJobs accountId={accountId} />}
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
