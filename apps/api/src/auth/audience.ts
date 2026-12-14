import { SetMetadata } from '@nestjs/common';
import type { CustomDecorator } from '@nestjs/common';
import type { Principal } from '@document-translator/auth';

export const AUDIENCE_KEY = 'dt:audience';

export const Audience = (audience: 'user' | 'admin'): CustomDecorator<string> =>
  SetMetadata(AUDIENCE_KEY, audience);

// Fields of the Fastify request that the guards and controllers rely on.
export interface AuthenticatedRequest {
  principal?: Principal;
  /** How the guard resolved the principal; token management needs a session, not a token. */
  credential?: 'session' | 'token';
  ip: string;
  body?: unknown;
  headers: Record<string, string | string[] | undefined>;
}
