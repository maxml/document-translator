'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { Button } from '@document-translator/ui';
import { isApiError, signOut } from '@/layers/shared/api';
import { forgetEverything, paths } from '@/layers/shared/lib';

export function SignOutButton() {
  const router = useRouter();
  const client = useQueryClient();
  const out = useMutation({
    mutationFn: async () => {
      try {
        await signOut();
      } catch (error) {
        // A session that already ended (it expired, or another tab signed out) is the state this click wants.
        if (!(isApiError(error) && error.status === 401)) throw error;
      }
    },
    onSuccess: async () => {
      client.clear();
      await forgetEverything();
      router.push(paths.signIn);
    },
  });
  return (
    <Button variant="secondary" loading={out.isPending} onClick={() => out.mutate()}>
      {out.isError ? 'Sign out failed, try again' : 'Sign out'}
    </Button>
  );
}
