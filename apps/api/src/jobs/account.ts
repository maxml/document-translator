import { AuthError } from '@document-translator/auth';
import type { AuthenticatedRequest } from '../auth/audience';
import type { IntakeAccount } from './intake.port';

/** The caller's account, from the principal the guard resolved; a route never reads an account from the request body. */
export function callerAccount(request: AuthenticatedRequest): IntakeAccount {
  const accountId = request.principal?.accountId;
  if (!accountId) throw new AuthError('unauthenticated');
  return { accountId };
}
