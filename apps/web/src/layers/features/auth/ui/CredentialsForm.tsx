'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { Alert, Button, Form, Input, Stack, Text, TextLink } from '@document-translator/ui';
import { queryKeys, registerAccount, signIn } from '@/layers/shared/api';
import { paths, safeNext } from '@/layers/shared/lib';
import { FailureAlert } from '@/layers/shared/ui';

export type CredentialsMode = 'sign-in' | 'register';

const COPY = {
  'sign-in': {
    title: 'Sign in',
    submit: 'Sign in',
    other: 'No account yet? Register',
    otherHref: paths.register,
  },
  register: {
    title: 'Create an account',
    submit: 'Register',
    other: 'Already have an account? Sign in',
    otherHref: paths.signIn,
  },
} as const;

export function CredentialsForm({ mode }: { mode: CredentialsMode }) {
  const copy = COPY[mode];
  const router = useRouter();
  const client = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const registeredFor = useRef<string | null>(null);
  const [missing, setMissing] = useState<{ email?: string; password?: string }>({});

  const submit = useMutation({
    mutationFn: async () => {
      const credentials = { email: email.trim(), password };
      // A retry after a failed sign in must not register the same address a second time.
      if (mode === 'register' && registeredFor.current !== credentials.email) {
        await registerAccount(credentials);
        registeredFor.current = credentials.email;
      }
      return signIn(credentials);
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: queryKeys.session.all });
      router.push(safeNext(new URLSearchParams(window.location.search).get('next')));
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const next: { email?: string; password?: string } = {};
    if (email.trim() === '') next.email = 'Enter your email address.';
    if (password === '') next.password = 'Enter your password.';
    setMissing(next);
    if (Object.keys(next).length === 0) submit.mutate();
  }

  return (
    <Stack gap="large" className="mx-auto w-full max-w-md">
      <Text variant="title">{copy.title}</Text>
      <Form onSubmit={onSubmit} aria-label={copy.title}>
        <Input
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          value={email}
          error={missing.email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <Input
          label="Password"
          type="password"
          name="password"
          autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
          value={password}
          error={missing.password}
          onChange={(event) => setPassword(event.target.value)}
        />
        {Object.keys(missing).length > 0 ? (
          <Alert severity="warning" code="form_incomplete" title="The form is not complete">
            Fix the fields marked below.
          </Alert>
        ) : null}
        {submit.isError ? <FailureAlert error={submit.error} /> : null}
        <Button type="submit" loading={submit.isPending}>
          {copy.submit}
        </Button>
      </Form>
      <TextLink href={copy.otherHref}>{copy.other}</TextLink>
    </Stack>
  );
}
