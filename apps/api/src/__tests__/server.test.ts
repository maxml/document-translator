import { buildServer } from '../server';
import { reportError } from '../error-reporter';
import type { AppDatabase } from '../db';
import { AuthError, type Auth } from '../auth';

jest.mock('../error-reporter', () => ({
  reportError: jest.fn(),
}));

const reportErrorMock = jest.mocked(reportError);

const fakeDatabase: AppDatabase = {
  connect: jest.fn(),
  disconnect: jest.fn(),
  ping: jest.fn().mockResolvedValue('ok'),
  listUsers: jest.fn().mockResolvedValue([]),
  createUser: jest.fn(),
};

// Only the guard function is used by these tests: one cookie value is a live session, every other value is not.
const fakeAuth = {
  resolvePrincipal: jest.fn(async (token: string | null | undefined) => {
    if (token === 'live-session') return { accountId: 'account_1', audience: 'user' };
    throw new AuthError('unauthenticated');
  }),
} as unknown as Auth;
const signedIn = { cookie: 'dt_user_session=live-session' };
const origins = { user: 'http://localhost:3000', admin: 'http://localhost:3100' };

describe('NestJS server', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('exposes Content-Disposition to the web app origin, so the browser can read the downloaded file name', async () => {
    const app = await buildServer({
      database: fakeDatabase,
      auth: fakeAuth,
      origins,
      corsOrigin: '*',
      logLevel: 'silent',
    });
    const res = await app.getHttpAdapter().getInstance().inject({
      method: 'GET',
      url: '/healthz',
      headers: { origin: origins.user },
    });
    expect(res.headers['access-control-allow-origin']).toBe(origins.user);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(String(res.headers['access-control-expose-headers']).toLowerCase()).toContain('content-disposition');
    expect(String(res.headers['access-control-expose-headers']).toLowerCase()).toContain('retry-after');
    await app.close();
  });

  it('answers the preflight of a cross-origin sign out (DELETE), which the browser sends before it signs out', async () => {
    const app = await buildServer({
      database: fakeDatabase,
      auth: fakeAuth,
      origins,
      corsOrigin: '*',
      logLevel: 'silent',
    });
    const res = await app.getHttpAdapter().getInstance().inject({
      method: 'OPTIONS',
      url: '/auth/session',
      headers: { origin: origins.user, 'access-control-request-method': 'DELETE' },
    });
    expect(res.statusCode).toBe(204);
    expect(String(res.headers['access-control-allow-methods']).split(',').map((method) => method.trim())).toContain('DELETE');
    await app.close();
  });

  it('allows exactly the methods the API has routes for across origins: no PUT and no PATCH', async () => {
    const app = await buildServer({ database: fakeDatabase, auth: fakeAuth, origins, corsOrigin: '*', logLevel: 'silent' });
    const res = await app.getHttpAdapter().getInstance().inject({
      method: 'OPTIONS',
      url: '/auth/session',
      headers: { origin: origins.user, 'access-control-request-method': 'DELETE' },
    });
    const methods = String(res.headers['access-control-allow-methods']).split(',').map((method) => method.trim()).sort();
    expect(methods).toEqual(['DELETE', 'GET', 'HEAD', 'POST']);
    await app.close();
  });

  it('answers the preflight of an origin that is not listed without any allowance, whatever method it asks for', async () => {
    const app = await buildServer({ database: fakeDatabase, auth: fakeAuth, origins, corsOrigin: '*', logLevel: 'silent' });
    for (const method of ['DELETE', 'PUT', 'PATCH', 'POST']) {
      const res = await app.getHttpAdapter().getInstance().inject({
        method: 'OPTIONS',
        url: '/auth/session',
        headers: { origin: 'https://evil.example', 'access-control-request-method': method },
      });
      // The browser needs this header to let a page read the answer; the credentials header alone grants nothing.
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    }
    await app.close();
  });

  it.each([
    ['DELETE', '/auth/session'],
    ['POST', '/api/users'],
    ['PUT', '/api/users'],
    ['PATCH', '/api/users'],
    ['GET', '/api/users'],
  ])('%s %s with a live session cookie from an origin that is not the web app is refused and carries no allowance', async (method, url) => {
    const app = await buildServer({ database: fakeDatabase, auth: fakeAuth, origins, corsOrigin: '*', logLevel: 'silent' });
    const res = await app.getHttpAdapter().getInstance().inject({
      method: method as 'GET',
      url,
      headers: { ...signedIn, origin: 'https://evil.example' },
      payload: method === 'GET' ? undefined : { email: 'a@b.co' },
    });
    // PUT and PATCH have no route: the point is that none answers 2xx, and none ever sets a CORS allowance.
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    if (method === 'DELETE' || method === 'POST' || method === 'GET') {
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe('origin_not_allowed');
    }
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    await app.close();
  });

  it('GET /healthz returns ok when DB ping succeeds', async () => {
    const app = await buildServer({
      database: fakeDatabase,
      auth: fakeAuth,
      origins,
      corsOrigin: '*',
      logLevel: 'silent',
    });
    const res = await app.getHttpAdapter().getInstance().inject({
      method: 'GET',
      url: '/healthz',
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe('ok');
    expect(body.checks.db.status).toBe('ok');
    expect(typeof body.checks.db.latencyMs).toBe('number');
    expect(body.version).toBeTruthy();
    expect(typeof body.uptime).toBe('number');
    await app.close();
  });

  it('GET /healthz surfaces the deploy gitSha when GIT_SHA is set', async () => {
    const previous = process.env.GIT_SHA;
    process.env.GIT_SHA = 'abc1234def5678';
    try {
      const app = await buildServer({
        database: fakeDatabase,
        auth: fakeAuth,
        origins,
        corsOrigin: '*',
        logLevel: 'silent',
      });
      const res = await app.getHttpAdapter().getInstance().inject({
        method: 'GET',
        url: '/healthz',
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().gitSha).toBe('abc1234def5678');
      await app.close();
    } finally {
      if (previous === undefined) delete process.env.GIT_SHA;
      else process.env.GIT_SHA = previous;
    }
  });

  it('GET /healthz/live returns ok without touching dependencies', async () => {
    const database: AppDatabase = {
      ...fakeDatabase,
      ping: jest.fn(),
    };
    const app = await buildServer({
      database,
      auth: fakeAuth,
      origins,
      corsOrigin: '*',
      logLevel: 'silent',
    });
    const res = await app.getHttpAdapter().getInstance().inject({
      method: 'GET',
      url: '/healthz/live',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('ok');
    expect(database.ping).not.toHaveBeenCalled();
    await app.close();
  });

  it('GET /healthz/ready returns 503 when DB is down', async () => {
    const downDatabase: AppDatabase = {
      ...fakeDatabase,
      ping: jest.fn().mockResolvedValue('down'),
    };
    const app = await buildServer({
      database: downDatabase,
      auth: fakeAuth,
      origins,
      corsOrigin: '*',
      logLevel: 'silent',
    });
    const res = await app.getHttpAdapter().getInstance().inject({
      method: 'GET',
      url: '/healthz/ready',
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().checks.db.status).toBe('down');
    await app.close();
  });

  it('GET /api/users returns the list to a signed-in client and 401 without a session', async () => {
    const app = await buildServer({
      database: fakeDatabase,
      auth: fakeAuth,
      origins,
      corsOrigin: '*',
      logLevel: 'silent',
    });
    const http = app.getHttpAdapter().getInstance();
    const res = await http.inject({ method: 'GET', url: '/api/users', headers: signedIn });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ users: [] });
    const anonymous = await http.inject({ method: 'GET', url: '/api/users' });
    expect(anonymous.statusCode).toBe(401);
    await app.close();
  });

  it('POST /api/users returns 400 for invalid input without reporting an error', async () => {
    const app = await buildServer({
      database: fakeDatabase,
      auth: fakeAuth,
      origins,
      corsOrigin: '*',
      logLevel: 'silent',
    });
    const http = app.getHttpAdapter().getInstance();
    const anonymous = await http.inject({
      method: 'POST',
      url: '/api/users',
      payload: { email: 'not-an-email' },
    });
    expect(anonymous.statusCode).toBe(401);
    const res = await http.inject({
      method: 'POST',
      url: '/api/users',
      headers: signedIn,
      payload: { email: 'not-an-email' },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().message).toBe('validation failed');
    expect(res.json().issues[0].path).toEqual(['email']);
    expect(reportErrorMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('OpenAPI docs route exposes request and response schemas', async () => {
    const app = await buildServer({
      database: fakeDatabase,
      auth: fakeAuth,
      origins,
      corsOrigin: '*',
      logLevel: 'silent',
    });
    const res = await app.getHttpAdapter().getInstance().inject({
      method: 'GET',
      url: '/docs/json',
    });

    expect(res.statusCode).toBe(200);
    const spec = res.json();
    const createUser = spec.paths['/api/users'].post;
    expect(createUser.requestBody.content['application/json'].schema.required).toContain('email');
    expect(
      createUser.responses['201'].content['application/json'].schema.properties.email.format,
    ).toBe('email');
    expect(
      createUser.responses['400'].content['application/json'].schema.properties.issues,
    ).toBeTruthy();
    await app.close();
  });
});
