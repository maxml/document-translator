import { createHash, randomBytes } from 'node:crypto';
import { AuthError } from './auth-error';
import { defaultPasswordHasher } from './password-hasher';
import type { PasswordHasher } from './password-hasher';
import { LoginRateLimiter } from './login-rate';
import type { LoginRateOptions } from './login-rate';
import { createAccountStore } from './account-store';
import type { AccountRole, AccountStore, Audience, TokenSummary } from './account-store';
import { assertAdministratorRole, bindPrincipal } from './principal';
import type { Principal } from './principal';

export interface CreateAuthOptions {
  databaseUrl: string;
  now?: () => Date;
  blockCheckIntervalMs?: number;
  sessionTtlMs?: number;
  loginRate?: LoginRateOptions;
  passwordHasher?: PasswordHasher;
  tokenTtlMs?: number;
}

export interface Auth {
  register(input: { email: string; password: string }): Promise<{ accountId: string }>;
  signIn(input: { email: string; password: string; audience: Audience; address?: string }): Promise<{ token: string; accountId: string; expiresAt: Date }>;
  signOut(token: string): Promise<void>;
  resolvePrincipal(token: string | null | undefined, audience: Audience): Promise<Principal>;
  readAccountState(accountId: string): Promise<{ blocked: boolean; blockedAt: Date | null; role: AccountRole } | null>;
  ensureFirstAdmin(input: { email: string; password: string }): Promise<{ created: boolean }>;
  /** Creates a personal access token for the account. The plaintext is in the result and nowhere else: only its hash is stored. */
  createToken(accountId: string, input: { name: string }): Promise<{ id: string; token: string; prefix: string; expiresAt: Date }>;
  /** The account of a bearer token; refuses an unknown, revoked or expired token and a blocked account on every call. */
  resolveToken(token: string | null | undefined): Promise<Principal>;
  listTokens(accountId: string): Promise<TokenSummary[]>;
  /** Revokes a token of this account; a token of another account (or a missing one) changes nothing and returns false. */
  revokeToken(accountId: string, tokenId: string): Promise<boolean>;
  close(): Promise<void>;
}

export type { TokenSummary } from './account-store';

/** The fixed start of every personal access token, so a person and a secret scanner can recognise one. */
export const TOKEN_PREFIX = 'dtp_';
const DEFAULT_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+$/;

function normalizeCredentials(input: unknown): { email: string; password: string } {
  if (typeof input !== 'object' || input === null) {
    throw new AuthError('invalid_input');
  }
  const credentials = input as { email?: unknown; password?: unknown };
  if (typeof credentials.email !== 'string' || typeof credentials.password !== 'string') {
    throw new AuthError('invalid_input');
  }
  const email = credentials.email.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(email) || credentials.password.length < 8 || credentials.password.length > 256) {
    throw new AuthError('invalid_input');
  }
  return { email, password: credentials.password };
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createAuth(options: CreateAuthOptions): Auth {
  const now = options.now ?? (() => new Date());
  const store: AccountStore = createAccountStore(options.databaseUrl);
  const hasher = options.passwordHasher ?? defaultPasswordHasher;
  const rateLimiter = new LoginRateLimiter(options.loginRate, now);
  const blockCheckIntervalMs = options.blockCheckIntervalMs ?? 15000;
  const sessionTtlMs = options.sessionTtlMs ?? 7 * 24 * 60 * 60 * 1000;
  const blockedCache = new Map<string, number>();
  let dummyHash: string | undefined;

  return {
    async register(input) {
      const credentials = normalizeCredentials(input);
      const passwordHash = await hasher.hash(credentials.password);
      const accountId = await store.insertAccount(credentials.email, passwordHash);
      if (accountId === null) {
        throw new AuthError('email_taken');
      }
      return { accountId };
    },
    async signIn(input) {
      const credentials = normalizeCredentials(input);
      if (input.audience !== 'user' && input.audience !== 'admin') {
        throw new AuthError('invalid_input');
      }
      if (input.address !== undefined && typeof input.address !== 'string') {
        throw new AuthError('invalid_input');
      }
      rateLimiter.check(credentials.email, input.address);
      const account = await store.findByEmail(credentials.email);
      let passwordHash: string;
      if (account === null) {
        dummyHash ??= await hasher.hash(randomBytes(16).toString('hex'));
        passwordHash = dummyHash;
      } else {
        passwordHash = account.passwordHash;
      }
      const passwordMatches = await hasher.verify(credentials.password, passwordHash);
      if (account === null || !passwordMatches) {
        throw new AuthError('invalid_credentials');
      }
      if (account.blockedAt !== null) {
        throw new AuthError('account_blocked');
      }
      if (input.audience === 'admin') {
        assertAdministratorRole(account.role);
      }
      const token = randomBytes(32).toString('base64url');
      const expiresAt = new Date(now().getTime() + sessionTtlMs);
      await store.insertSession({
        tokenHash: hashToken(token),
        accountId: account.id,
        audience: input.audience,
        expiresAt,
      });
      return { token, accountId: account.id, expiresAt };
    },
    async signOut(token) {
      await store.deleteSession(hashToken(token));
    },
    async resolvePrincipal(token, audience) {
      if (typeof token !== 'string' || token.length === 0) {
        throw new AuthError('unauthenticated');
      }
      const session = await store.findSession(hashToken(token));
      if (session === null) {
        throw new AuthError('unauthenticated');
      }
      const currentTime = now().getTime();
      if (currentTime >= session.expiresAt.getTime() || session.audience !== audience) {
        throw new AuthError('unauthenticated');
      }
      const checkedAt = blockedCache.get(session.accountId);
      if (blockCheckIntervalMs === 0 || checkedAt === undefined || currentTime - checkedAt >= blockCheckIntervalMs) {
        const account = await store.findById(session.accountId);
        if (account === null) {
          blockedCache.delete(session.accountId);
          throw new AuthError('unauthenticated');
        }
        if (account.blockedAt !== null) {
          blockedCache.delete(session.accountId);
          throw new AuthError('account_blocked');
        }
        blockedCache.set(session.accountId, currentTime);
        if (blockedCache.size > 10000) {
          blockedCache.clear();
        }
      }
      const principal = { accountId: session.accountId, audience };
      return bindPrincipal(principal, async (accountId) => {
        const account = await store.findById(accountId);
        return account?.role ?? null;
      });
    },
    async readAccountState(accountId) {
      const account = await store.findById(accountId);
      if (account === null) {
        return null;
      }
      return {
        blocked: account.blockedAt !== null,
        blockedAt: account.blockedAt,
        role: account.role,
      };
    },
    async ensureFirstAdmin(input) {
      const credentials = normalizeCredentials(input);
      const passwordHash = await hasher.hash(credentials.password);
      const accountId = await store.createFirstAdmin(credentials.email, passwordHash);
      return { created: accountId !== null };
    },
    async createToken(accountId, input) {
      const name = typeof input.name === 'string' ? input.name.trim() : '';
      if (name.length === 0 || name.length > 80) {
        throw new AuthError('invalid_input');
      }
      // 256 bits from the system source, after a fixed recognisable prefix.
      const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
      const expiresAt = new Date(now().getTime() + (options.tokenTtlMs ?? DEFAULT_TOKEN_TTL_MS));
      const prefix = token.slice(0, TOKEN_PREFIX.length + 4);
      const id = await store.insertToken({ tokenHash: hashToken(token), accountId, prefix, name, expiresAt });
      return { id, token, prefix, expiresAt };
    },
    async resolveToken(token) {
      if (typeof token !== 'string' || !token.startsWith(TOKEN_PREFIX)) {
        throw new AuthError('unauthenticated');
      }
      const row = await store.findToken(hashToken(token));
      if (row === null || row.revokedAt !== null || now().getTime() >= row.expiresAt.getTime()) {
        throw new AuthError('unauthenticated');
      }
      // A token never outlives the block of its account: the state is read on every call, without the session cache.
      const account = await store.findById(row.accountId);
      if (account === null) {
        throw new AuthError('unauthenticated');
      }
      if (account.blockedAt !== null) {
        throw new AuthError('account_blocked');
      }
      return bindPrincipal({ accountId: row.accountId, audience: 'user' }, async (accountId) => {
        const current = await store.findById(accountId);
        return current?.role ?? null;
      });
    },
    listTokens: (accountId) => store.listTokens(accountId),
    revokeToken: (accountId, tokenId) => store.revokeToken(accountId, tokenId),
    async close() {
      await store.close();
    },
  };
}
