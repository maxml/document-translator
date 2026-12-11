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

export class FirstAdminEmailTakenError extends Error {
  constructor() {
    super('the first administrator email is already registered as another account; choose another FIRST_ADMIN_EMAIL or remove the account');
    this.name = 'FirstAdminEmailTakenError';
  }
}
