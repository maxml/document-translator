import { randomUUID } from 'node:crypto';
import type * as pg from 'pg';
import { migratedDatabase, connect, type TestDb } from '../../db/test/helpers/database';
import { insertJob } from '../../db/test/helpers/rows';
import type { Auth, CreateAuthOptions } from './index';

export interface Clock {
  now(): Date;
  advance(ms: number): void;
  set(d: Date): void;
}

export interface AuthFixture {
  db: TestDb;
  clock: Clock;
  auth: Auth;
  admin: pg.Client;
  hasherCalls: { hash: number; verify: number };
  extraAuth(opts?: Partial<CreateAuthOptions>): Auth;
  stop(): Promise<void>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function pkg(): any {
  return require('./index');
}

function makeClock(start: Date): Clock {
  let current = start.getTime();
  return {
    now: () => new Date(current),
    advance: (ms) => {
      current += ms;
    },
    set: (d) => {
      current = d.getTime();
    },
  };
}

export async function startAuthFixture(
  opts: { authOptions?: Partial<CreateAuthOptions>; share?: AuthFixture } = {},
): Promise<AuthFixture> {
  const { share } = opts;
  const mod = pkg();
  if (typeof mod.createAuth !== 'function') {
    throw new Error('createAuth is not exported by packages/auth/src/index.ts');
  }
  const db = share ? share.db : await migratedDatabase();
  const clock = share ? share.clock : makeClock(new Date('2026-12-11T12:00:00.000Z'));
  const hasherCalls = { hash: 0, verify: 0 };
  const d = mod.defaultPasswordHasher;
  const passwordHasher = {
    hash: (p: string) => {
      hasherCalls.hash++;
      return d.hash(p);
    },
    verify: (p: string, h: string) => {
      hasherCalls.verify++;
      return d.verify(p, h);
    },
  };
  const base = {
    databaseUrl: db.appUrl,
    now: () => clock.now(),
    loginRate: { perAccount: 1000, perAddress: 1000, windowMs: 60000 },
    passwordHasher,
    ...opts.authOptions,
  };
  const instances: Auth[] = [];
  const build = (extra: Partial<CreateAuthOptions>): Auth => {
    const created: Auth = mod.createAuth({ ...base, ...extra });
    instances.push(created);
    return created;
  };
  const auth = build({});
  const admin = await connect(db.adminUrl);
  return {
    db,
    clock,
    auth,
    admin,
    hasherCalls,
    extraAuth: (o = {}) => build(o),
    stop: async () => {
      for (const a of instances) {
        await a.close().catch(() => undefined);
      }
      await admin.end().catch(() => undefined);
      if (!share) await db.drop();
    },
  };
}

export async function setAccount(
  f: AuthFixture,
  accountId: string,
  set: { role?: 'user' | 'admin'; blocked_at?: Date | null },
): Promise<void> {
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const col of ['role', 'blocked_at'] as const) {
    if (set[col] === undefined) continue;
    values.push(set[col]);
    sets.push(`${col} = $${values.length}`);
  }
  if (sets.length === 0) return;
  values.push(accountId);
  await f.admin.query(`UPDATE accounts SET ${sets.join(', ')} WHERE id = $${values.length}`, values);
}

export async function newAccount(
  f: AuthFixture,
  opts: { email?: string; password?: string; role?: 'user' | 'admin'; blocked?: boolean } = {},
): Promise<{ accountId: string; email: string; password: string }> {
  const email = opts.email ?? `${randomUUID()}@example.test`;
  const password = opts.password ?? 'correct horse battery';
  const { accountId } = await f.auth.register({ email, password });
  if (opts.role !== undefined || opts.blocked) {
    await setAccount(f, accountId, { role: opts.role, blocked_at: opts.blocked ? f.clock.now() : undefined });
  }
  return { accountId, email, password };
}

export async function insertJobFor(
  f: AuthFixture,
  accountId: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  return insertJob(f.admin, { ...overrides, account_id: accountId });
}

export async function sessionCount(f: AuthFixture, accountId?: string): Promise<number> {
  const res = accountId === undefined
    ? await f.admin.query('SELECT count(*)::int AS n FROM sessions')
    : await f.admin.query('SELECT count(*)::int AS n FROM sessions WHERE account_id = $1', [accountId]);
  return res.rows[0].n as number;
}
