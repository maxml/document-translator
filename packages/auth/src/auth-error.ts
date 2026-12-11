import type { AuthErrorCode } from '@document-translator/shared-types';
import { authErrorMessage } from '@document-translator/shared-types';

export class AuthError extends Error {
  readonly code: AuthErrorCode;
  readonly retryAfterSeconds?: number;

  constructor(code: AuthErrorCode, options?: { retryAfterSeconds?: number }) {
    super(authErrorMessage(code));
    this.name = 'AuthError';
    this.code = code;
    if (options?.retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = options.retryAfterSeconds;
    }
  }
}
