import { describe, expect, it, jest } from '@jest/globals';
import { buildServer } from '../server';
import type { AppDatabase } from '../db';
import { AuthError, type Auth } from '../auth';

// DT-001 Must not: "Add product behaviour: the three applications answer health checks and nothing else."
// The API carries a users endpoint that lists every account and creates accounts for anyone who asks, and
// the web home page calls it. Once the schema lands, the list is an unauthenticated read of every email.
// Property: a request with no session can neither read the accounts nor create one.
const account = {
  id: 'user_1',
  email: 'someone@example.com',
  name: 'Someone',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

function database(): AppDatabase {
  return {
    connect: jest.fn(async () => undefined),
    disconnect: jest.fn(async () => undefined),
    ping: jest.fn(async () => 'ok' as const),
    listUsers: jest.fn(async () => [account]),
    createUser: jest.fn(async () => account),
  } as unknown as AppDatabase;
}

const auth = {
  resolvePrincipal: jest.fn(async () => {
    throw new AuthError('unauthenticated');
  }),
} as unknown as Auth;
const origins = { user: 'http://localhost:3000', admin: 'http://localhost:3100' };

describe('accounts without a session', () => {
  it('GET /api/users with no session does not return the accounts', async () => {
    const app = await buildServer({ database: database(), auth, origins, corsOrigin: '*', logLevel: 'silent' });
    try {
      const res = await app.getHttpAdapter().getInstance().inject({ method: 'GET', url: '/api/users' });
      expect(res.body).not.toContain('someone@example.com');
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('POST /api/users with no session creates no account', async () => {
    const db = database();
    const app = await buildServer({ database: db, auth, origins, corsOrigin: '*', logLevel: 'silent' });
    try {
      const res = await app.getHttpAdapter().getInstance().inject({
        method: 'POST',
        url: '/api/users',
        payload: { email: 'new@example.com', name: 'New' },
      });
      expect(db.createUser).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
});
