import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { errorText } from '@document-translator/shared-types';
import { renderWithClient } from '@/test/utils';
import { server } from '@/test/msw/server';
import { API, authProblem } from '@/test/msw/handlers';
import { CredentialsForm } from './CredentialsForm';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => '/en/sign-in',
}));

async function fill(email: string, password: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Email'), email);
  await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: /^(sign in|register)$/i }));
}

describe('sign in', () => {
  it('signs in and goes to the start page; the answer carries no token the page keeps', async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post(`${API}/auth/session`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ accountId: 'a1' });
      }),
      http.get(`${API}/auth/me`, () => HttpResponse.json({ accountId: 'a1' })),
    );
    renderWithClient(<CredentialsForm mode="sign-in" />);
    await fill('ada@example.com', 'correct horse');
    await waitFor(() => expect(push).toHaveBeenCalledWith('/en'));
    expect(bodies).toEqual([{ email: 'ada@example.com', password: 'correct horse' }]);
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it('asks for both fields before it calls the API', async () => {
    renderWithClient(<CredentialsForm mode="sign-in" />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter your email address.')).toBeInTheDocument();
    expect(screen.getByText('Enter your password.')).toBeInTheDocument();
    // A screen reader hears the refusal: it is an alert, not only text beside the fields.
    expect(screen.getByRole('alert')).toHaveTextContent('The form is not complete');
  });

  it.each([
    ['invalid_credentials', 401],
    ['account_blocked', 403],
    ['origin_not_allowed', 403],
  ])('a refusal with %s shows its own message and next step and its code', async (code, status) => {
    server.use(http.post(`${API}/auth/session`, () => authProblem(code, status)));
    renderWithClient(<CredentialsForm mode="sign-in" />);
    await fill('ada@example.com', 'wrong');
    const text = errorText(code);
    expect(await screen.findByText(text?.message ?? '')).toBeInTheDocument();
    expect(screen.getByText(new RegExp(text?.next_step.slice(0, 30) ?? ''))).toBeInTheDocument();
    expect(screen.getByText(code)).toBeInTheDocument();
  });

  it('a rate limit says how long to wait', async () => {
    server.use(http.post(`${API}/auth/session`, () => authProblem('rate_limited', 429, { 'retry-after': '42' })));
    renderWithClient(<CredentialsForm mode="sign-in" />);
    await fill('ada@example.com', 'wrong');
    expect(await screen.findByText(/Wait 42 seconds/)).toBeInTheDocument();
  });

  it('a lost connection is named as one, and a second press tries again', async () => {
    server.use(http.post(`${API}/auth/session`, () => HttpResponse.error()));
    renderWithClient(<CredentialsForm mode="sign-in" />);
    await fill('ada@example.com', 'x');
    expect(await screen.findByText('The connection to the service was lost.')).toBeInTheDocument();
    server.use(http.post(`${API}/auth/session`, () => HttpResponse.json({ accountId: 'a1' })));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(push).toHaveBeenCalled());
  });

  it('does not follow a next parameter that leaves this application', async () => {
    server.use(http.post(`${API}/auth/session`, () => HttpResponse.json({ accountId: 'a1' })));
    window.history.pushState({}, '', '/en/sign-in?next=https%3A%2F%2Fevil.example%2F');
    push.mockClear();
    try {
      renderWithClient(<CredentialsForm mode="sign-in" />);
      await fill('ada@example.com', 'x');
      await waitFor(() => expect(push).toHaveBeenCalledWith('/en'));
    } finally {
      window.history.pushState({}, '', '/');
    }
  });

  it('follows a next parameter that is a path of this application', async () => {
    server.use(http.post(`${API}/auth/session`, () => HttpResponse.json({ accountId: 'a1' })));
    window.history.pushState({}, '', '/en/sign-in?next=%2Fen%2Fjobs%2Fabc');
    push.mockClear();
    try {
      renderWithClient(<CredentialsForm mode="sign-in" />);
      await fill('ada@example.com', 'x');
      await waitFor(() => expect(push).toHaveBeenCalledWith('/en/jobs/abc'));
    } finally {
      window.history.pushState({}, '', '/');
    }
  });
});

describe('register', () => {
  it('registers, then signs in', async () => {
    const calls: string[] = [];
    server.use(
      http.post(`${API}/auth/register`, () => {
        calls.push('register');
        return HttpResponse.json({ accountId: 'a1' }, { status: 201 });
      }),
      http.post(`${API}/auth/session`, () => {
        calls.push('session');
        return HttpResponse.json({ accountId: 'a1' });
      }),
      http.get(`${API}/auth/me`, () => HttpResponse.json({ accountId: 'a1' })),
    );
    push.mockClear();
    renderWithClient(<CredentialsForm mode="register" />);
    await fill('new@example.com', 'a long password');
    await waitFor(() => expect(push).toHaveBeenCalledWith('/en'));
    expect(calls).toEqual(['register', 'session']);
  });

  it.each([
    ['email_taken', 409],
    ['invalid_input', 400],
  ])('%s shows its own message', async (code, status) => {
    server.use(http.post(`${API}/auth/register`, () => authProblem(code, status)));
    renderWithClient(<CredentialsForm mode="register" />);
    await fill('taken@example.com', 'x');
    expect(await screen.findByText(errorText(code)?.message ?? '')).toBeInTheDocument();
  });

  it('a retry after a failed sign in does not register the address twice', async () => {
    let registers = 0;
    server.use(
      http.post(`${API}/auth/register`, () => {
        registers += 1;
        return HttpResponse.json({ accountId: 'a1' }, { status: 201 });
      }),
      http.post(`${API}/auth/session`, () => HttpResponse.error()),
    );
    renderWithClient(<CredentialsForm mode="register" />);
    await fill('new@example.com', 'a long password');
    await screen.findByText('The connection to the service was lost.');
    server.use(http.post(`${API}/auth/session`, () => HttpResponse.json({ accountId: 'a1' })));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Register' }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(registers).toBe(1);
  });
});
