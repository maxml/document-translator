import {
  createHash,
  createHmac,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';
import type { User } from '@document-translator/shared-types';
import type {
  AuthService,
  AuthSession,
  AuthUser,
  PasswordLoginInput,
  PasswordRegistrationInput,
} from './index';

const scrypt = promisify(scryptCallback);
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30;
const OAUTH_STATE_TTL_MS = 1000 * 60 * 10;

/** Storage surface required by the self-hosted Custom provider. */
export interface AuthDatabase {
  findPasswordUserByEmail(email: string): Promise<{ user: User; passwordHash: string } | null>;
  /**
   * Create a password user, or claim an existing passwordless one (e.g. a user
   * created by the demo `POST /api/users` flow) by setting its password. The
   * claim is limited to passwordless, non-OAuth accounts: an email already
   * carrying a password, or linked to an OAuth `AuthAccount` (Google sign-in),
   * is rejected with `DuplicateUserError` and never silently taken over.
   */
  createPasswordUser(input: { email: string; name?: string; passwordHash: string }): Promise<User>;
  createAuthSession(input: {
    tokenHash: string;
    userId: string;
    provider: string;
    expiresAt: Date;
  }): Promise<void>;
  findAuthSessionByTokenHash(
    tokenHash: string,
  ): Promise<{ user: User; provider: string; expiresAt: Date } | null>;
  deleteAuthSessionByTokenHash(tokenHash: string): Promise<void>;
  upsertOAuthUser(input: {
    provider: string;
    providerAccountId: string;
    email: string;
    name?: string;
  }): Promise<User>;
}

export interface CustomAuthOptions {
  allowedRedirectOrigins?: string[];
}

type OAuthState = {
  redirectOrigin?: string;
  stateVerifierHash: string;
  expiresAt: number;
};

export class CustomAuthService implements AuthService {
  private readonly secret = authSecret();
  private readonly allowedRedirectOrigins: Set<string>;

  constructor(
    private readonly database: AuthDatabase,
    options: CustomAuthOptions = {},
  ) {
    this.allowedRedirectOrigins = new Set(
      (options.allowedRedirectOrigins ?? authRedirectOrigins()).map(normalizeOrigin),
    );
  }

  async verifyToken(token: string): Promise<AuthUser | null> {
    const session = await this.database.findAuthSessionByTokenHash(hashToken(token));
    if (!session || session.expiresAt.getTime() <= Date.now()) {
      return null;
    }
    return toAuthUser(session.user, session.provider);
  }

  async registerWithPassword(input: PasswordRegistrationInput): Promise<AuthSession> {
    const user = await this.database.createPasswordUser({
      email: normalizeEmail(input.email),
      name: input.name,
      passwordHash: await hashPassword(input.password),
    });
    return this.createSession(user, 'custom');
  }

  async loginWithPassword(input: PasswordLoginInput): Promise<AuthSession | null> {
    const account = await this.database.findPasswordUserByEmail(normalizeEmail(input.email));
    if (!account || !(await verifyPassword(input.password, account.passwordHash))) {
      return null;
    }
    return this.createSession(account.user, 'custom');
  }

  async logout(token: string): Promise<void> {
    await this.database.deleteAuthSessionByTokenHash(hashToken(token));
  }

  async createGoogleAuthorizationUrl(input: { redirectOrigin?: string }): Promise<{
    authorizationUrl: string;
    stateVerifier: string;
  }> {
    const redirectOrigin = this.validateRedirectOrigin(input.redirectOrigin);
    const google = googleOAuthConfig();
    const stateVerifier = randomBytes(32).toString('base64url');
    const state = createStateToken(
      {
        redirectOrigin,
        stateVerifierHash: hashToken(stateVerifier),
        expiresAt: Date.now() + OAUTH_STATE_TTL_MS,
      },
      this.secret,
    );
    const params = new URLSearchParams({
      client_id: google.clientId,
      redirect_uri: google.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      access_type: 'offline',
      prompt: 'select_account',
    });
    return {
      authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?' + params,
      stateVerifier,
    };
  }

  async completeGoogleOAuth(input: {
    code: string;
    state: string;
    stateVerifier: string;
  }): Promise<AuthSession> {
    const state = verifyStateToken(input.state, this.secret);
    if (!safeEqual(hashToken(input.stateVerifier), state.stateVerifierHash)) {
      throw new Error('Invalid Google OAuth state verifier.');
    }

    const profile = await fetchGoogleProfile(input.code);
    const user = await this.database.upsertOAuthUser({
      provider: 'google',
      providerAccountId: profile.sub,
      email: normalizeEmail(profile.email),
      name: profile.name,
    });
    return {
      ...(await this.createSession(user, 'google')),
      redirectOrigin: state.redirectOrigin,
    };
  }

  private validateRedirectOrigin(value: string | undefined): string | undefined {
    if (!value) return undefined;
    const origin = normalizeOrigin(value);
    if (!this.allowedRedirectOrigins.has(origin)) {
      throw new Error('Unapproved Google OAuth redirect origin.');
    }
    return origin;
  }

  private async createSession(user: User, provider: string): Promise<AuthSession> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await this.database.createAuthSession({
      tokenHash: hashToken(token),
      userId: user.id,
      provider,
      expiresAt,
    });
    return { token, user: toAuthUser(user, provider), expiresAt };
  }
}

export function getAuthService(database: AuthDatabase, options?: CustomAuthOptions): AuthService {
  return new CustomAuthService(database, options);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('base64url');
  const derivedKey = (await scrypt(password, salt, 64)) as Buffer;
  return ['scrypt', salt, derivedKey.toString('base64url')].join('$');
}

export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  const [algorithm, salt, expected] = passwordHash.split('$');
  if (algorithm !== 'scrypt' || !salt || !expected) {
    return false;
  }

  const derivedKey = (await scrypt(password, salt, 64)) as Buffer;
  return safeEqual(derivedKey.toString('base64url'), expected);
}

function authSecret(): string {
  const secret = process.env.AUTH_SECRET;
  const placeholder = 'replace-with-a-long-random-secret';

  if (process.env.NODE_ENV === 'production' && (!secret || secret === placeholder)) {
    throw new Error('AUTH_SECRET must be set to a unique random value in production.');
  }

  return secret ?? placeholder;
}

function authRedirectOrigins(): string[] {
  const configured = process.env.CORS_ORIGIN;
  if (!configured || configured === '*') return ['http://localhost:3000'];
  return configured
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export function createStateToken(state: OAuthState, secret: string): string {
  const payload = base64UrlEncode(JSON.stringify(state));
  return payload + '.' + sign(payload, secret);
}

export function verifyStateToken(token: string, secret: string): OAuthState {
  const parts = token.split('.');
  const payload = parts[0];
  const signature = parts[1];
  if (
    parts.length !== 2 ||
    !payload ||
    !signature ||
    !safeEqual(signature, sign(payload, secret))
  ) {
    throw new Error('Invalid Google OAuth state.');
  }

  let parsed: Partial<OAuthState>;
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as Partial<OAuthState>;
  } catch {
    throw new Error('Invalid Google OAuth state.');
  }

  if (typeof parsed.expiresAt !== 'number' || parsed.expiresAt <= Date.now()) {
    throw new Error('Google OAuth state expired.');
  }
  if (typeof parsed.stateVerifierHash !== 'string' || !parsed.stateVerifierHash) {
    throw new Error('Invalid Google OAuth state.');
  }
  if (parsed.redirectOrigin !== undefined && typeof parsed.redirectOrigin !== 'string') {
    throw new Error('Invalid Google OAuth state.');
  }

  return {
    redirectOrigin: parsed.redirectOrigin,
    stateVerifierHash: parsed.stateVerifierHash,
    expiresAt: parsed.expiresAt,
  };
}

export async function fetchGoogleProfile(code: string): Promise<{
  sub: string;
  email: string;
  name?: string;
}> {
  const google = googleOAuthConfig();
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: google.clientId,
      client_secret: google.clientSecret,
      redirect_uri: google.redirectUri,
    }),
  });

  if (!tokenResponse.ok) {
    throw new Error('Google OAuth token exchange failed.');
  }

  const token = (await tokenResponse.json()) as { access_token?: string };
  if (!token.access_token) {
    throw new Error('Google OAuth token response did not include an access token.');
  }

  const profileResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { authorization: 'Bearer ' + token.access_token },
  });
  if (!profileResponse.ok) {
    throw new Error('Google profile lookup failed.');
  }

  const profile = (await profileResponse.json()) as {
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };
  if (!profile.sub || !profile.email) {
    throw new Error('Google profile response was missing required identity fields.');
  }
  if (profile.email_verified !== true) {
    throw new Error('Google account email is not verified.');
  }

  return { sub: profile.sub, email: profile.email, name: profile.name };
}

function googleOAuthConfig(): {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
} {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI;

  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error(
      'GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI are required for Google auth.',
    );
  }

  return { clientId, clientSecret, redirectUri };
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function base64UrlEncode(value: string): string {
  return Buffer.from(value, 'utf-8').toString('base64url');
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function normalizeOrigin(value: string): string {
  const url = new URL(value);
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error('OAuth redirect origin must be an HTTP(S) origin without a path.');
  }
  return url.origin;
}

function toAuthUser(user: User, provider: string): AuthUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    provider,
  };
}
