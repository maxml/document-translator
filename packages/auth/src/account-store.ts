import { Pool } from 'pg';
import { FirstAdminEmailTakenError } from './auth-error';

export type Audience = 'user' | 'admin';
export type AccountRole = 'user' | 'admin';

export interface AccountRow {
  id: string;
  email: string;
  passwordHash: string;
  role: AccountRole;
  blockedAt: Date | null;
}

export interface SessionRow {
  id: string;
  accountId: string;
  audience: Audience;
  expiresAt: Date;
}

export interface AccountStore {
  findByEmail(email: string): Promise<AccountRow | null>;
  findById(id: string): Promise<AccountRow | null>;
  insertAccount(email: string, passwordHash: string): Promise<string | null>;
  createFirstAdmin(email: string, passwordHash: string): Promise<string | null>;
  insertSession(input: {
    tokenHash: string;
    accountId: string;
    audience: Audience;
    expiresAt: Date;
  }): Promise<void>;
  findSession(tokenHash: string): Promise<SessionRow | null>;
  deleteSession(tokenHash: string): Promise<void>;
  close(): Promise<void>;
}

interface AccountDbRow {
  id: string;
  email: string;
  password_hash: string;
  role: AccountRole;
  blocked_at: Date | null;
}

interface SessionDbRow {
  id: string;
  account_id: string;
  audience: Audience;
  expires_at: Date;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toAccountRow(row: AccountDbRow): AccountRow {
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    role: row.role,
    blockedAt: row.blocked_at,
  };
}

function toSessionRow(row: SessionDbRow): SessionRow {
  return {
    id: row.id,
    accountId: row.account_id,
    audience: row.audience,
    expiresAt: row.expires_at,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505'
  );
}

function isFirstAdminEmailTaken(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P0001' &&
    'message' in error &&
    error.message === 'first_admin_email_taken'
  );
}

export function createAccountStore(databaseUrl: string): AccountStore {
  const pool = new Pool({ connectionString: databaseUrl, max: 5 });
  // An idle-connection error must not crash the process; the next query reconnects.
  pool.on('error', () => undefined);

  return {
    async findByEmail(email) {
      const result = await pool.query<AccountDbRow>(
        'SELECT id, email, password_hash, role, blocked_at FROM accounts WHERE lower(email) = lower($1)',
        [email],
      );
      const row = result.rows[0];
      return row ? toAccountRow(row) : null;
    },
    async findById(id) {
      if (!UUID_PATTERN.test(id)) return null;
      const result = await pool.query<AccountDbRow>(
        'SELECT id, email, password_hash, role, blocked_at FROM accounts WHERE id = $1',
        [id],
      );
      const row = result.rows[0];
      return row ? toAccountRow(row) : null;
    },
    async insertAccount(email, passwordHash) {
      try {
        const result = await pool.query<{ id: string }>(
          'INSERT INTO accounts (email, password_hash) VALUES ($1, $2) RETURNING id',
          [email, passwordHash],
        );
        return result.rows[0]?.id ?? null;
      } catch (error) {
        if (isUniqueViolation(error)) return null;
        throw error;
      }
    },
    async createFirstAdmin(email, passwordHash) {
      try {
        const result = await pool.query<{ id: string | null }>(
          'SELECT public.create_first_admin($1, $2) AS id',
          [email, passwordHash],
        );
        return result.rows[0]?.id ?? null;
      } catch (error) {
        if (isFirstAdminEmailTaken(error)) throw new FirstAdminEmailTakenError();
        throw error;
      }
    },
    async insertSession(input) {
      await pool.query(
        'INSERT INTO sessions (token_hash, account_id, audience, expires_at) VALUES ($1, $2, $3, $4)',
        [input.tokenHash, input.accountId, input.audience, input.expiresAt],
      );
    },
    async findSession(tokenHash) {
      const result = await pool.query<SessionDbRow>(
        'SELECT id, account_id, audience, expires_at FROM sessions WHERE token_hash = $1',
        [tokenHash],
      );
      const row = result.rows[0];
      return row ? toSessionRow(row) : null;
    },
    async deleteSession(tokenHash) {
      await pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
    },
    async close() {
      await pool.end();
    },
  };
}
