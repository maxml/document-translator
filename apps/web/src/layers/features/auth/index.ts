// Public API for the `auth` feature: the credentials form (sign in and register), the gate that needs a session,
// the sign out button and the session hook. The session is an httpOnly cookie; nothing here stores a token.
export { CredentialsForm, type CredentialsMode } from './ui/CredentialsForm';
export { RequireSession } from './ui/RequireSession';
export { SignOutButton } from './ui/SignOutButton';
export { useSession, type SessionState } from './model/useSession';
