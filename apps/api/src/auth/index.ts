export { createAuth, AuthError, requireAdministrator } from '@document-translator/auth';
export type { Auth, CreateAuthOptions, Principal } from '@document-translator/auth';
// The legacy provider-agnostic facade; only the type is kept for callers that still name it.
export type { AuthService } from '@document-translator/auth';
