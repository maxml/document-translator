import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/utils';
import { server } from '@/test/msw/server';
import { API } from '@/test/msw/handlers';
import { RequireSession } from './RequireSession';

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace }),
  usePathname: () => '/en/jobs/abc',
}));

describe('RequireSession', () => {
  it('shows its content to a signed in person', async () => {
    server.use(http.get(`${API}/auth/me`, () => HttpResponse.json({ accountId: 'a1' })));
    renderWithClient(<RequireSession>secret content</RequireSession>);
    expect(await screen.findByText('secret content')).toBeInTheDocument();
  });

  it('sends anyone else to sign in and brings them back to the same page', async () => {
    renderWithClient(<RequireSession>secret content</RequireSession>);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/en/sign-in?next=%2Fen%2Fjobs%2Fabc'));
    expect(screen.queryByText('secret content')).not.toBeInTheDocument();
  });

  it('a lost connection is shown as one, with a way to try again, and does not send anyone to sign in', async () => {
    replace.mockClear();
    server.use(http.get(`${API}/auth/me`, () => HttpResponse.error()));
    renderWithClient(<RequireSession>secret content</RequireSession>);
    expect(await screen.findByText('The connection to the service was lost.')).toBeInTheDocument();
    server.use(http.get(`${API}/auth/me`, () => HttpResponse.json({ accountId: 'a1' })));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('secret content')).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });
});
