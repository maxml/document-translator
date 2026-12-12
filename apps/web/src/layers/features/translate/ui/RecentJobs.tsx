'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Panel, Stack, Text, TextLink } from '@document-translator/ui';
import { STATE_LABEL, getJob, isApiError } from '@/layers/shared/api';
import { paths, recentJobs, type RememberedJob } from '@/layers/shared/lib';

function Row({ job }: { job: RememberedJob }) {
  // One ask of the API per row, so a list of finished jobs does not keep asking.
  const status = useQuery({
    queryKey: ['recent-job', job.id],
    queryFn: ({ signal }) => getJob(job.id, signal),
    retry: false,
    refetchOnWindowFocus: false,
  });
  let state = 'Checking...';
  if (status.isSuccess) state = STATE_LABEL[status.data.state] ?? status.data.state;
  else if (status.isError) state = isApiError(status.error) && status.error.status === 404 ? 'No longer available' : 'State unknown';
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-2">
      <TextLink href={paths.job(job.id)}>{job.fileName}</TextLink>
      <Text variant="muted">{`${job.sourceLanguage} to ${job.targetLanguage}, ${state}`}</Text>
    </li>
  );
}

/** The translations this browser started, remembered in IndexedDB, so a job in flight can be found again. */
export function RecentJobs({ accountId }: { accountId: string }) {
  // The rows are held with the account they were read for, and shown only for the account that is signed in now:
  // while the read for a new account is pending, the previous account's rows are never on screen.
  const [loaded, setLoaded] = useState<{ accountId: string; jobs: RememberedJob[] }>({ accountId, jobs: [] });
  useEffect(() => {
    let live = true;
    void recentJobs(accountId).then((found) => {
      if (live) setLoaded({ accountId, jobs: found.filter((job) => job.accountId === accountId) });
    });
    return () => {
      live = false;
    };
  }, [accountId]);
  const jobs = loaded.accountId === accountId ? loaded.jobs : [];
  if (jobs.length === 0) return null;
  return (
    <Panel title="Your recent translations">
      <Stack>
        <ul className="flex flex-col gap-3">
          {jobs.map((job) => (
            <Row key={job.id} job={job} />
          ))}
        </ul>
      </Stack>
    </Panel>
  );
}
