'use client';

import { RequireSession } from '@/layers/features/auth';
import { JobStatusView } from '@/layers/features/job';
import { AppFrame } from '@/layers/widgets/app-frame';

export function JobPage({ id }: { id: string }) {
  return (
    <AppFrame>
      <RequireSession>
        <JobStatusView id={id} />
      </RequireSession>
    </AppFrame>
  );
}
