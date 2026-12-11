import type { Auth } from '@document-translator/auth';
import { defineMessages } from '@document-translator/logger';

defineMessages([
  'first administrator created',
  'first administrator not configured',
] as const);

export async function ensureFirstAdminFromEnv(
  auth: Pick<Auth, 'ensureFirstAdmin'>,
  env: Record<string, string | undefined>,
  logger?: { info(object: object, message: string): void },
): Promise<void> {
  const email = env.FIRST_ADMIN_EMAIL;
  const password = env.FIRST_ADMIN_PASSWORD;

  if (!email || !password) {
    logger?.info({}, 'first administrator not configured');
    return;
  }

  const { created } = await auth.ensureFirstAdmin({ email, password });
  if (created) {
    logger?.info({}, 'first administrator created');
  }
}
