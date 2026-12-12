import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/utils';
import { server } from '@/test/msw/server';
import { API, jobStatus, problem } from '@/test/msw/handlers';
import type { RememberedJob } from '@/layers/shared/lib';
import { RecentJobs } from './RecentJobs';

const reads = new Map<string, Promise<RememberedJob[]>>();
const forgetJob = vi.fn(() => Promise.resolve());
vi.mock('@/layers/shared/lib', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/layers/shared/lib')>()),
  forgetJob: (id: string) => (forgetJob as (id: string) => Promise<void>)(id),
  recentJobs: (accountId: string) => reads.get(accountId) ?? Promise.resolve([]),
}));

const row = (id: string, accountId: string, fileName: string): RememberedJob => ({
  id,
  accountId,
  fileName,
  sourceLanguage: 'en',
  targetLanguage: 'uk',
  createdAt: 1,
});

describe('the list of recent translations', () => {
  it('never shows the rows of the previous account, not even while the read for the new account is pending', async () => {
    server.use(http.get(`${API}/jobs/:id`, ({ params }) => HttpResponse.json(jobStatus({ id: String(params.id), state: 'succeeded' }))));
    reads.set('a', Promise.resolve([row('j1', 'a', 'confidential-of-a.md')]));
    reads.set('b', new Promise(() => undefined));
    const { rerender } = renderWithClient(<RecentJobs accountId="a" />);
    expect(await screen.findByText('confidential-of-a.md')).toBeInTheDocument();
    rerender(<RecentJobs accountId="b" />);
    expect(screen.queryByText('confidential-of-a.md')).not.toBeInTheDocument();
  });

  it('shows no file name for a job the API refuses to this account, and drops it from the browser', async () => {
    server.use(http.get(`${API}/jobs/:id`, () => problem('job_not_found', 404)));
    reads.set('a', Promise.resolve([row('j1', 'a', 'refused-to-a.md')]));
    renderWithClient(<RecentJobs accountId="a" />);
    await waitFor(() => expect(forgetJob).toHaveBeenCalledWith('j1'));
    expect(screen.queryByText('refused-to-a.md')).not.toBeInTheDocument();
  });

  it('shows no file name for a job the API has not answered about', async () => {
    server.use(http.get(`${API}/jobs/:id`, () => problem('intake_unavailable', 503)));
    reads.set('a', Promise.resolve([row('j1', 'a', 'unknown-to-a.md')]));
    renderWithClient(<RecentJobs accountId="a" />);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.queryByText('unknown-to-a.md')).not.toBeInTheDocument();
    expect(forgetJob).not.toHaveBeenCalled();
  });

  it('a finished job whose parts all stayed in the source language is listed as nothing translated, and one with some kept says so', async () => {
    server.use(
      http.get(`${API}/jobs/:id`, ({ params }) =>
        HttpResponse.json(
          params.id === 'j1'
            ? jobStatus({ id: 'j1', state: 'succeeded', units: { done: 4, dead: 0, total: 4 }, low_confidence_count: 4 })
            : jobStatus({ id: 'j2', state: 'succeeded', units: { done: 4, dead: 0, total: 4 }, low_confidence_count: 1 }),
        ),
      ),
    );
    reads.set('a', Promise.resolve([row('j1', 'a', 'all-kept.md'), row('j2', 'a', 'one-kept.md')]));
    renderWithClient(<RecentJobs accountId="a" />);
    expect(await screen.findByText(/Nothing was translated/)).toBeInTheDocument();
    expect(await screen.findByText(/1 part of the text left in the source language/)).toBeInTheDocument();
  });

  it('one failure to get an answer does not leave the link out: the row asks again and shows the file when it is answered', async () => {
    let asked = 0;
    server.use(
      http.get(`${API}/jobs/:id`, ({ params }) => {
        asked += 1;
        return asked === 1 ? problem('intake_unavailable', 503) : HttpResponse.json(jobStatus({ id: String(params.id), state: 'succeeded' }));
      }),
    );
    reads.set('a', Promise.resolve([row('j1', 'a', 'late-answer.md')]));
    renderWithClient(<RecentJobs accountId="a" />);
    expect(await screen.findByText('late-answer.md', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(forgetJob).not.toHaveBeenCalled();
  });

  it('shows only rows of the account it was asked for, even if the store hands back more', async () => {
    server.use(http.get(`${API}/jobs/:id`, ({ params }) => HttpResponse.json(jobStatus({ id: String(params.id), state: 'succeeded' }))));
    reads.set('b', Promise.resolve([row('j1', 'a', 'of-a.md'), row('j2', 'b', 'of-b.md')]));
    renderWithClient(<RecentJobs accountId="b" />);
    expect(await screen.findByText('of-b.md')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('of-a.md')).not.toBeInTheDocument());
  });
});
