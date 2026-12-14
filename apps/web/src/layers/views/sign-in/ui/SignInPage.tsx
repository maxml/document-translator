'use client';

import { CredentialsForm } from '@/layers/features/auth';
import { GuestFrame } from '@/layers/widgets/app-frame';

export function SignInPage() {
  return (
    <GuestFrame>
      <CredentialsForm mode="sign-in" />
    </GuestFrame>
  );
}
