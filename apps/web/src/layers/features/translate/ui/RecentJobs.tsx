'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Panel, Stack, Text, TextLink } from '@document-translator/ui';
import { STATE_LABEL, getJob, isApiError } from '@/layers/shared/api';
import { forgetJob, paths, recentJobs, type RememberedJob } from '@/layers/shared/lib';

function Row({ job }: { job: RememberedJob }) {
  // One ask of the API per row, so a list of finished jobs does not keep asking.
  const status = useQuery({
    queryKey: ['recent-job', job.accountId, job.id],
    queryFn: ({ signal }) => getJob(job.id, signal),
    // A refusal that says the job is not this account's is final; a failure to get an answer is tried again a few
    // times, so one hiccup does not leave the link out until a reload.
    retry: (count, error) => !(isApiError(error) && error.status === 404) && count < 3,
    refetchOnWindowFocus: false,
  });
  const gone = status.isError && isApiError(status.error) && status.error.status === 404;
  // The API answers a job only to its owner. A file name is therefore shown only for a job the API has just
  // confirmed for the account at the cookie; a job it refuses (another account's, or gone) is dropped from the list
  // and from this browser, and a job it has not answered about is not shown at all.
  useEffect(() => {
    if (gone) void forgetJob(job.id);
  }, [gone, job.id]);
  if (!status.isSuccess) return null;
  const state = STATE_LABEL[status.data.state] ?? status.data.state;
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
