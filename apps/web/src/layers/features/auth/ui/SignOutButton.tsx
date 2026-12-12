'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { Button } from '@document-translator/ui';
import { signOut } from '@/layers/shared/api';
import { paths } from '@/layers/shared/lib';

export function SignOutButton() {
  const router = useRouter();
  const client = useQueryClient();
  const out = useMutation({
    mutationFn: signOut,
    onSuccess: () => {
      client.clear();
      router.push(paths.signIn);
    },
  });
  return (
    <Button variant="secondary" loading={out.isPending} onClick={() => out.mutate()}>
      {out.isError ? 'Sign out failed, try again' : 'Sign out'}
    </Button>
  );
}
