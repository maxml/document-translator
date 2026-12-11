import messages from './auth.messages.json';

export const AUTH_ERROR_CODES = [
  'unauthenticated',
  'invalid_credentials',
  'account_blocked',
  'admin_role_required',
  'rate_limited',
  'email_taken',
  'invalid_input',
  'origin_not_allowed',
] as const;

export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number];

export const AUTH_ERROR_STATUS: Record<AuthErrorCode, { status: number }> = {
  unauthenticated: { status: 401 },
  invalid_credentials: { status: 401 },
  account_blocked: { status: 403 },
  admin_role_required: { status: 403 },
  rate_limited: { status: 429 },
  email_taken: { status: 409 },
  invalid_input: { status: 400 },
  origin_not_allowed: { status: 403 },
};

const MESSAGES: Record<AuthErrorCode, { message: string; next_step: string }> = messages;

export function authErrorMessage(code: AuthErrorCode): string {
  return MESSAGES[code].message;
}

export function authErrorNextStep(code: AuthErrorCode): string {
  return MESSAGES[code].next_step;
}
