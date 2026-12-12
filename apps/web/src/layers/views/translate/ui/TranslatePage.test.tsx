import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/utils';
import { server } from '@/test/msw/server';
import { API, jobStatus, problem } from '@/test/msw/handlers';
import { TranslatePage } from './TranslatePage';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => '/en',
}));

const rememberJob = vi.fn(() => Promise.resolve());
const forgetOtherAccounts = vi.fn(() => Promise.resolve());
const forgetEverything = vi.fn(() => Promise.resolve());
vi.mock('@/layers/shared/lib', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/layers/shared/lib')>()),
  rememberJob: (...args: unknown[]) => (rememberJob as (...a: unknown[]) => Promise<void>)(...args),
  forgetEverything: () => forgetEverything(),
  rememberLanguages: () => Promise.resolve(),
  recalledLanguages: () => Promise.resolve(undefined),
  recentJobs: () => Promise.resolve([]),
  forgetOtherAccounts: (...args: unknown[]) => (forgetOtherAccounts as (...a: unknown[]) => Promise<void>)(...args),
}));

beforeEach(() => {
  rememberJob.mockClear();
  forgetOtherAccounts.mockClear();
  push.mockClear();
});

describe('the translate page and the account that is signed in', () => {
  it('drops what this browser remembers for any other account as soon as it knows who is signed in', async () => {
    server.use(http.get(`${API}/auth/me`, () => HttpResponse.json({ accountId: 'account-b' })));
    renderWithClient(<TranslatePage />);
    await screen.findByText('Translate a document');
    await waitFor(() => expect(forgetOtherAccounts).toHaveBeenCalledWith('account-b'));
  });

  it('a 503 from the session check clears nothing the browser remembers: only a real 401 may', async () => {
    server.use(http.get(`${API}/auth/me`, () => HttpResponse.json({ code: 'intake_unavailable', message: 'x' }, { status: 503 })));
    renderWithClient(<TranslatePage />);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(forgetOtherAccounts).not.toHaveBeenCalled();
    expect(forgetEverything).not.toHaveBeenCalled();
  });

  async function fillForm() {
    await screen.findByText('Translate a document');
    const user = userEvent.setup();
    await user.upload(document.querySelector('input[type="file"]') as HTMLInputElement, new File(['# Hi\n'], 'b.md', { type: 'text/markdown' }));
    await user.selectOptions(screen.getByLabelText('Source language'), 'en');
    await user.selectOptions(screen.getByLabelText('Target language'), 'uk');
    return user;
  }

  const created = () => http.post(`${API}/jobs`, () => HttpResponse.json({ id: 'job-9', state: 'queued', status_url: '/jobs/job-9' }, { status: 202 }));

  it('remembers a new job under the account the API proves owns it', async () => {
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json({ accountId: 'account-a' })),
      http.get(`${API}/jobs/job-9`, () => HttpResponse.json(jobStatus({ id: 'job-9', state: 'queued' }))),
      created(),
    );
    renderWithClient(<TranslatePage />);
    const user = await fillForm();
    await user.click(screen.getByRole('button', { name: 'Translate' }));
    await waitFor(() => expect(rememberJob).toHaveBeenCalledWith(expect.objectContaining({ id: 'job-9', accountId: 'account-a' })));
  });

  it('remembers nothing when the person at the cookie changed between the upload and the check of its owner', async () => {
    // A's upload was accepted; before the page asks who owns the job, another tab signs out and in as B.
    let current = 'account-a';
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json({ accountId: current })),
      http.get(`${API}/jobs/job-9`, () => {
        current = 'account-b';
        return HttpResponse.json(jobStatus({ id: 'job-9', state: 'queued' }));
      }),
      created(),
    );
    renderWithClient(<TranslatePage />);
    const user = await fillForm();
    await user.click(screen.getByRole('button', { name: 'Translate' }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(rememberJob).not.toHaveBeenCalled();
  });

  it('remembers nothing under an account that is refused the job', async () => {
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json({ accountId: 'account-b' })),
      http.get(`${API}/jobs/job-9`, () => problem('job_not_found', 404)),
      created(),
    );
    renderWithClient(<TranslatePage />);
    const user = await fillForm();
    await user.click(screen.getByRole('button', { name: 'Translate' }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(rememberJob).not.toHaveBeenCalled();
  });

  it('a transient failure of the check of the owner does not lose the list entry: it is tried again', async () => {
    let asked = 0;
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json({ accountId: 'account-a' })),
      http.get(`${API}/jobs/job-9`, () => {
        asked += 1;
        return asked === 1 ? problem('intake_unavailable', 503) : HttpResponse.json(jobStatus({ id: 'job-9', state: 'queued' }));
      }),
      created(),
    );
    renderWithClient(<TranslatePage />);
    const user = await fillForm();
    await user.click(screen.getByRole('button', { name: 'Translate' }));
    await waitFor(() => expect(rememberJob).toHaveBeenCalledWith(expect.objectContaining({ id: 'job-9', accountId: 'account-a' })), {
      timeout: 5000,
    });
    expect(asked).toBe(2);
  });

  it('the file one person chose is never offered to the next account that appears in the same tab', async () => {
    let current = 'account-a';
    server.use(http.get(`${API}/auth/me`, () => HttpResponse.json({ accountId: current })));
    const { queryClient } = renderWithClient(<TranslatePage />);
    await fillForm();
    expect(screen.getByText('b.md')).toBeInTheDocument();
    // The same account revalidating keeps what was chosen.
    await queryClient.invalidateQueries({ queryKey: ['session'] });
    expect(screen.getByText('b.md')).toBeInTheDocument();
    current = 'account-b';
    await queryClient.invalidateQueries({ queryKey: ['session'] });
    await waitFor(() => expect(screen.queryByText('b.md')).not.toBeInTheDocument());
  });

  it('moves to the job at once, whatever the checks of its owner are doing', async () => {
    let hang = false;
    server.use(
      http.get(`${API}/auth/me`, () => (hang ? new Promise<Response>(() => undefined) : HttpResponse.json({ accountId: 'account-a' }))),
      created(),
    );
    renderWithClient(<TranslatePage />);
    const user = await fillForm();
    hang = true;
    await user.click(screen.getByRole('button', { name: 'Translate' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/en/jobs/job-9'));
  });

  it('neither shows nor deletes anything for a cached account while the check that may replace it is pending', async () => {
    // The tab holds account A; another tab signs in as B; the check that runs when this tab is back answers B, late.
    let hold = false;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(`${API}/auth/me`, async () => {
        if (!hold) return HttpResponse.json({ accountId: 'account-a' });
        await held;
        return HttpResponse.json({ accountId: 'account-b' });
      }),
    );
    const { queryClient } = renderWithClient(<TranslatePage />);
    await screen.findByText('Translate a document');
    await waitFor(() => expect(forgetOtherAccounts).toHaveBeenCalledWith('account-a'));
    forgetOtherAccounts.mockClear();
    hold = true;
    void queryClient.invalidateQueries({ queryKey: ['session'] });
    await new Promise((resolve) => setTimeout(resolve, 200));
    // A is cached but no longer confirmed: nothing is deleted on its strength.
    expect(forgetOtherAccounts).not.toHaveBeenCalled();
    release();
    await waitFor(() => expect(forgetOtherAccounts).toHaveBeenCalledWith('account-b'));
    expect(forgetOtherAccounts).not.toHaveBeenCalledWith('account-a');
  });
});
