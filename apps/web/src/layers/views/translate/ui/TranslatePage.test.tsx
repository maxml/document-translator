import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/utils';
import { server } from '@/test/msw/server';
import { API } from '@/test/msw/handlers';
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

  it('remembers a new job under the account the API names now, not the one a stale cache still names', async () => {
    // The tab was opened for account A; before the job is made, another person signs in, in another tab, and the
    // API (it reads the cookie) answers for that one.
    let current = 'account-a';
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json({ accountId: current })),
      http.post(`${API}/jobs`, () => HttpResponse.json({ id: 'job-9', state: 'queued', status_url: '/jobs/job-9' }, { status: 202 })),
    );
    renderWithClient(<TranslatePage />);
    await screen.findByText('Translate a document');
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const user = userEvent.setup();
    await user.upload(input, new File(['# Hi\n'], 'b.md', { type: 'text/markdown' }));
    await user.selectOptions(screen.getByLabelText('Source language'), 'en');
    await user.selectOptions(screen.getByLabelText('Target language'), 'uk');
    current = 'account-b';
    await user.click(screen.getByRole('button', { name: 'Translate' }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(rememberJob).toHaveBeenCalledWith(expect.objectContaining({ id: 'job-9', accountId: 'account-b' }));
  });
});
