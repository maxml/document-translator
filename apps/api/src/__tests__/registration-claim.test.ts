import { buildServer } from '../server';
import { getDatabase, disconnectDatabase } from '../db';
import { getAuthService } from '../auth';

// Drive the real `db` claim logic + the real CustomAuthService through HTTP, with
// Prisma replaced by an in-memory store. Proves that an email created by the
// public `POST /api/users` flow (passwordless) can still register, instead of
// being permanently locked out by a 409.
jest.mock('@prisma/client', () => {
  interface Row {
    id: string;
    email: string;
    name: string | null;
    passwordHash: string | null;
    createdAt: Date;
  }
  const users: Row[] = [];
  const sessions: Array<{
    tokenHash: string;
    userId: string;
    provider: string;
    expiresAt: Date;
  }> = [];
  const accounts: Array<{
    id: string;
    provider: string;
    providerAccountId: string;
    userId: string;
  }> = [];
  let seq = 0;
  // The error a model call raises on a unique violation, in the shape the database package reads.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { UNIQUE_VIOLATION_LIBRARY_CODE, UNIQUE_VIOLATION_SQLSTATE } = require('@document-translator/db/errors');
  const uniqueViolation = () =>
    Object.assign(new Error('Unique constraint failed'), {
      code: UNIQUE_VIOLATION_LIBRARY_CODE,
      meta: {
        driverAdapterError: {
          cause: {
            originalCode: UNIQUE_VIOLATION_SQLSTATE,
            kind: 'UniqueConstraintViolation',
            constraint: { index: 'users_email_key' },
          },
        },
      },
    });

  return {
    PrismaClient: jest.fn().mockImplementation(() => ({
      $connect: jest.fn().mockResolvedValue(undefined),
      $disconnect: jest.fn().mockResolvedValue(undefined),
      $queryRaw: jest.fn().mockResolvedValue([{ ok: 1 }]),
      user: {
        create: jest.fn(async ({ data }: { data: Partial<Row> }) => {
          if (users.some((u) => u.email === data.email)) throw uniqueViolation();
          const row: Row = {
            id: `u_${(seq += 1)}`,
            email: data.email as string,
            name: data.name ?? null,
            passwordHash: data.passwordHash ?? null,
            createdAt: new Date(),
          };
          users.push(row);
          return { ...row };
        }),
        findUnique: jest.fn(async ({ where }: { where: { email?: string; id?: string } }) => {
          const row = users.find((u) =>
            where.email !== undefined ? u.email === where.email : u.id === where.id,
          );
          return row ? { ...row } : null;
        }),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
          const row = users.find((u) => u.id === where.id);
          if (!row) throw new Error('not found');
          Object.assign(row, data);
          return { ...row };
        }),
        // Used by upsertOAuthUser (the Google sign-in flow) to create/refresh a
        // passwordless User keyed by email.
        upsert: jest.fn(
          async ({
            where,
            update,
            create,
          }: {
            where: { email: string };
            update: Partial<Row>;
            create: Partial<Row>;
          }) => {
            const row = users.find((u) => u.email === where.email);
            if (row) {
              Object.assign(row, update);
              return { ...row };
            }
            const created: Row = {
              id: `u_${(seq += 1)}`,
              email: create.email as string,
              name: create.name ?? null,
              passwordHash: create.passwordHash ?? null,
              createdAt: new Date(),
            };
            users.push(created);
            return { ...created };
          },
        ),
        findMany: jest.fn(async () => users.map((u) => ({ ...u }))),
      },
      authSession: {
        create: jest.fn(async ({ data }: { data: (typeof sessions)[number] }) => {
          sessions.push(data);
        }),
        findUnique: jest.fn(async ({ where }: { where: { tokenHash: string } }) => {
          return sessions.find((s) => s.tokenHash === where.tokenHash) ?? null;
        }),
        deleteMany: jest.fn(async () => undefined),
      },
      authAccount: {
        // The claim guard queries this: a passwordless user with ANY linked
        // account is an OAuth identity and must never be claimed via register.
        findFirst: jest.fn(async ({ where }: { where: { userId: string } }) => {
          return accounts.find((a) => a.userId === where.userId) ?? null;
        }),
        findUnique: jest.fn(
          async ({
            where,
          }: {
            where: { provider_providerAccountId: { provider: string; providerAccountId: string } };
          }) => {
            const key = where.provider_providerAccountId;
            const row = accounts.find(
              (a) => a.provider === key.provider && a.providerAccountId === key.providerAccountId,
            );
            return row ? { ...row } : null;
          },
        ),
        upsert: jest.fn(
          async ({
            where,
            update,
            create,
          }: {
            where: { provider_providerAccountId: { provider: string; providerAccountId: string } };
            update: { userId: string };
            create: { provider: string; providerAccountId: string; userId: string };
          }) => {
            const key = where.provider_providerAccountId;
            const row = accounts.find(
              (a) => a.provider === key.provider && a.providerAccountId === key.providerAccountId,
            );
            if (row) {
              Object.assign(row, update);
              return { ...row };
            }
            const created = { id: `a_${(seq += 1)}`, ...create };
            accounts.push(created);
            return { ...created };
          },
        ),
      },
    })),
  };
});

jest.mock('../error-reporter', () => ({ reportError: jest.fn() }));

describe('registration claims a demo-created passwordless user', () => {
  afterAll(async () => {
    await disconnectDatabase();
  });

  it('POST /api/users then /api/auth/register (same email) succeeds; a second register 4xxs', async () => {
    const database = getDatabase();
    const auth = getAuthService(database);
    const app = await buildServer({ database, auth, corsOrigin: '*', logLevel: 'silent' });
    const http = app.getHttpAdapter().getInstance();
    const email = 'demo@example.com';

    // 0) A session issued by the real auth service: creating accounts needs one.
    const staff = await http.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'staff@example.com', password: 'password123' },
    });
    expect(staff.statusCode).toBe(201);
    const headers = { authorization: `Bearer ${staff.json().token}` };

    // The same call without a session is refused.
    const anonymous = await http.inject({
      method: 'POST',
      url: '/api/users',
      payload: { email, name: 'Demo' },
    });
    expect(anonymous.statusCode).toBe(401);

    // 1) Passwordless creation by a signed-in user (the demo flow).
    const created = await http.inject({
      method: 'POST',
      url: '/api/users',
      headers,
      payload: { email, name: 'Demo' },
    });
    expect(created.statusCode).toBe(201);

    // 2) Registering the same email claims the account instead of 409-ing.
    const register = await http.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password: 'password123' },
    });
    expect(register.statusCode).toBe(201);
    expect(register.json().user.id).toBe(created.json().id);
    expect(register.json().token).toEqual(expect.any(String));

    // 3) A second registration is a genuine duplicate (password now set) → 409.
    const again = await http.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password: 'password123' },
    });
    expect(again.statusCode).toBe(409);

    await app.close();
  });

  // Security: an account created by Google OAuth is passwordless too, but it is
  // NOT an orphan — it has a linked AuthAccount. A stranger who knows the email
  // must not be able to hijack it by registering a password. (#1)
  it('refuses to claim an OAuth-linked passwordless account via register → 409', async () => {
    const database = getDatabase();
    const auth = getAuthService(database);
    const app = await buildServer({ database, auth, corsOrigin: '*', logLevel: 'silent' });
    const http = app.getHttpAdapter().getInstance();
    const email = 'oauth-owner@example.com';

    // Simulate a completed Google sign-in: a passwordless User + a linked
    // AuthAccount row (exactly what completeGoogleOAuth → upsertOAuthUser does).
    const oauthUser = await database.upsertOAuthUser({
      provider: 'google',
      providerAccountId: 'google-sub-123',
      email,
      name: 'OAuth Owner',
    });

    // The attacker tries to register the victim's email with a password.
    const register = await http.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email, password: 'attacker-password' },
    });
    expect(register.statusCode).toBe(409);

    // The account stays passwordless — login with the attacker password fails.
    const login = await http.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email, password: 'attacker-password' },
    });
    expect(login.statusCode).toBe(401);

    // And the OAuth identity is untouched.
    const stillOAuth = await database.findPasswordUserByEmail(email);
    expect(stillOAuth).toBeNull();
    expect(oauthUser.email).toBe(email);

    await app.close();
  });
});
