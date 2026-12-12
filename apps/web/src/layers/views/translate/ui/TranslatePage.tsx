'use client';

import { useRouter } from 'next/navigation';
import { Stack, Text } from '@document-translator/ui';
import { RequireSession } from '@/layers/features/auth';
import { TranslateForm } from '@/layers/features/translate';
import { paths } from '@/layers/shared/lib';
import { AppFrame } from '@/layers/widgets/app-frame';

export function TranslatePage() {
  const router = useRouter();
  return (
    <AppFrame>
      <RequireSession>
        <Stack gap="large">
          <Text variant="title">Translate a document</Text>
          <Text variant="muted">
            Leave the source language on detect and the service finds it. The job keeps its own page, so you can close
            this one and come back to it.
          </Text>
          <TranslateForm onCreated={(id) => router.push(paths.job(id))} />
        </Stack>
      </RequireSession>
    </AppFrame>
  );
}
