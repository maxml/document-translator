import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/utils';
import { server } from '@/test/msw/server';
import { API } from '@/test/msw/handlers';
import { SignOutButton } from './SignOutButton';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn() }) }));

const forgetEverything = vi.fn(() => Promise.resolve());
vi.mock('@/layers/shared/lib', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/layers/shared/lib')>()),
  forgetEverything: () => forgetEverything(),
}));

beforeEach(() => {
  push.mockClear();
  forgetEverything.mockClear();
});

describe('signing out', () => {
  it('clears what the browser remembers and goes to sign in', async () => {
    server.use(http.delete(`${API}/auth/session`, () => new HttpResponse(null, { status: 204 })));
    renderWithClient(<SignOutButton />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/en/sign-in'));
    expect(forgetEverything).toHaveBeenCalledTimes(1);
  });

  it('a session that had already ended is signed out all the same: the list is cleared, not left on disk', async () => {
    server.use(http.delete(`${API}/auth/session`, () => HttpResponse.json({ code: 'unauthenticated', message: 'x' }, { status: 401 })));
    renderWithClient(<SignOutButton />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/en/sign-in'));
    expect(forgetEverything).toHaveBeenCalledTimes(1);
  });

  it('a refusal that is not about the session keeps the person signed in and says the sign out failed', async () => {
    server.use(http.delete(`${API}/auth/session`, () => HttpResponse.json({ code: 'internal_error', message: 'x' }, { status: 500 })));
    renderWithClient(<SignOutButton />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('button', { name: 'Sign out failed, try again' })).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    expect(forgetEverything).not.toHaveBeenCalled();
  });
});
