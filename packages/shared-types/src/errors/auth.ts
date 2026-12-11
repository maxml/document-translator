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

export const AUTH_ERROR_STATUS: Record<AuthErrorCode, number> = {
  unauthenticated: 401,
  invalid_credentials: 401,
  account_blocked: 403,
  admin_role_required: 403,
  rate_limited: 429,
  email_taken: 409,
  invalid_input: 400,
  origin_not_allowed: 403,
};

const MESSAGES: Record<AuthErrorCode, string> = messages;

export function authErrorMessage(code: AuthErrorCode): string {
  return MESSAGES[code];
}
