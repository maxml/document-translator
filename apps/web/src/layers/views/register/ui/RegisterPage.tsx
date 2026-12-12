'use client';

import { CredentialsForm } from '@/layers/features/auth';
import { GuestFrame } from '@/layers/widgets/app-frame';

export function RegisterPage() {
  return (
    <GuestFrame>
      <CredentialsForm mode="register" />
    </GuestFrame>
  );
}
