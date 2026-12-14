'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Form, Input, PageShell, Stack, Text } from '@document-translator/ui';

type Health = { status: string; checks?: Record<string, { status: string }> };
type View = { state: 'loading' } | { state: 'signed-out'; error?: string } | { state: 'signed-in'; accountId: string; health?: Health };

// The administrator sign in and overview. Sessions, roles and the role check are the API's
// (`POST /auth/admin/session`, `GET /auth/admin/me`, `DELETE /auth/admin/session`); this page only calls them.
export function AdminConsole({ apiUrl }: { apiUrl: string }) {
  const [view, setView] = useState<View>({ state: 'loading' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const call = useCallback(
    (path: string, init?: RequestInit) => fetch(`${apiUrl}${path}`, { credentials: 'include', cache: 'no-store', ...init }),
    [apiUrl],
  );

  const load = useCallback(async () => {
    try {
      const me = await call('/auth/admin/me');
      if (!me.ok) {
        const body = (await me.json().catch(() => ({}))) as { message?: string };
        setView({ state: 'signed-out', error: me.status === 403 ? body.message ?? 'This account is not an administrator.' : undefined });
        return;
      }
      const { accountId } = (await me.json()) as { accountId: string };
      const ready = await call('/healthz/ready').catch(() => null);
      const health = ready ? ((await ready.json().catch(() => undefined)) as Health | undefined) : undefined;
      setView({ state: 'signed-in', accountId, health: health ?? { status: 'unreachable' } });
    } catch {
      setView({ state: 'signed-out', error: 'The API cannot be reached.' });
    }
  }, [call]);

  useEffect(() => {
    void load();
  }, [load]);

  async function signIn(event: FormEvent) {
    event.preventDefault();
    const response = await call('/auth/admin/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: email.trim(), password }),
    }).catch(() => null);
    if (!response?.ok) {
      const body = response ? ((await response.json().catch(() => ({}))) as { message?: string }) : {};
      setView({ state: 'signed-out', error: body.message ?? 'Sign in failed.' });
      return;
    }
    await load();
  }

  async function signOut() {
    await call('/auth/admin/session', { method: 'DELETE' }).catch(() => null);
    setPassword('');
    setView({ state: 'signed-out' });
  }

  return (
    <PageShell actions={view.state === 'signed-in' ? <Button variant="secondary" onClick={signOut}>Sign out</Button> : undefined}>
      <Stack gap="large" className="mx-auto w-full max-w-md">
        <Text variant="title">Administration</Text>
        {view.state === 'loading' && <Text variant="muted">Checking the session…</Text>}
        {view.state === 'signed-out' && (
          <Form onSubmit={signIn} aria-label="Administrator sign in">
            {view.error && <Alert severity="error">{view.error}</Alert>}
            <Input label="Email" type="email" name="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <Input label="Password" type="password" name="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            <Button type="submit">Sign in</Button>
          </Form>
        )}
        {view.state === 'signed-in' && (
          <Stack gap="medium">
            <Text>Signed in as administrator ({view.accountId}).</Text>
            <Text variant="muted">Service health: {view.health?.status ?? 'unknown'}</Text>
            {view.health?.checks &&
              Object.entries(view.health.checks).map(([name, check]) => (
                <Text key={name} variant="muted">
                  {name}: {check.status}
                </Text>
              ))}
          </Stack>
        )}
      </Stack>
    </PageShell>
  );
}
