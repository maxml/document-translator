/* eslint-disable @typescript-eslint/no-require-imports */
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createLogger } from '@document-translator/logger';
import type { AppDatabase } from '../db';
import type { AuthFixture } from '../../../../packages/auth/src/test-helpers';

// The package helpers are required lazily so that a missing production module fails only the tests that start a fixture.
type AuthHelpers = typeof import('../../../../packages/auth/src/test-helpers');
type StartOpts = NonNullable<Parameters<AuthHelpers['startAuthFixture']>[0]>;

export interface ApiFixture extends AuthFixture {
  app: NestFastifyApplication;
  origins: { user: string; admin: string };
  usersCalls(): number;
  logs(): string;
}

export interface Res {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  json: any;
  text: string;
  cookies: Record<string, { value: string; attrs: string[]; raw: string }>;
}

type Route = { method: string; path: string };
const tracked = new WeakMap<object, Route[]>();
let trackingInstalled = false;

export function trackRoutes(instance: any): Route[] {
  const list: Route[] = [];
  instance.addHook('onRoute', (opts: any) => {
    for (const m of [opts.method].flat() as string[]) {
      if (m !== 'HEAD' && m !== 'OPTIONS') list.push({ method: m, path: opts.url });
    }
  });
  return list;
}

function installRouteTracking(): void {
  if (trackingInstalled) return;
  trackingInstalled = true;
  const actual = jest.requireActual('@nestjs/platform-fastify');
  jest.doMock('@nestjs/platform-fastify', () => ({
    ...actual,
    FastifyAdapter: class extends actual.FastifyAdapter {
      constructor(...a: any[]) {
        super(...a);
        tracked.set(this.getInstance(), trackRoutes(this.getInstance()));
      }
    },
  }));
}

export function routeTable(f: ApiFixture): Route[] {
  const list = tracked.get(f.app.getHttpAdapter().getInstance());
  if (!list) throw new Error('routeTable: the app of this fixture was not built through the tracked FastifyAdapter');
  return list.map((r) => ({ ...r }));
}

export async function startApiFixture(opts: {
  authOptions?: StartOpts['authOptions'];
  env?: Record<string, string | undefined>;
  logLevel?: 'silent' | 'debug';
  share?: AuthFixture | ApiFixture;
} = {}): Promise<ApiFixture> {
  const { startAuthFixture } = require('../../../../packages/auth/src/test-helpers') as AuthHelpers;
  const base = await startAuthFixture({ authOptions: opts.authOptions, share: opts.share });
  installRouteTracking();
  let users = 0;
  const database = {
    connect: async () => undefined,
    disconnect: async () => undefined,
    ping: async () => 'ok',
    listUsers: async () => { users++; return []; },
    createUser: async () => { users++; throw new Error('createUser must not run in tests'); },
  } as unknown as AppDatabase;
  const origins = { user: 'http://localhost:3000', admin: 'http://localhost:3100' };
  const lines: string[] = [];
  const logger = opts.logLevel === 'debug'
    ? createLogger({ name: 'dt-test', level: 'debug' }, { write: (line: string) => { lines.push(line); } })
    : undefined;
  let app: NestFastifyApplication;
  try {
    const { buildServer } = require('../server');
    app = await buildServer({ database, auth: base.auth, origins, corsOrigin: `${origins.user},${origins.admin}`, logLevel: opts.logLevel ?? 'silent', logger, env: opts.env ?? {} });
    await app.init();
  } catch (error) {
    await base.stop();
    throw error;
  }
  const stop = async () => {
    try { await app.close(); } finally { await base.stop(); }
  };
  return { ...base, app, origins, usersCalls: () => users, logs: () => lines.join(''), stop };
}

function parseSetCookie(raw: string | string[] | undefined): Res['cookies'] {
  const out: Res['cookies'] = {};
  for (const line of raw === undefined ? [] : [raw].flat()) {
    const [pair, ...attrs] = line.split(';');
    const eq = pair.indexOf('=');
    if (eq < 0) continue;
    out[pair.slice(0, eq).trim()] = {
      value: pair.slice(eq + 1).trim(),
      attrs: attrs.map((a) => a.trim().toLowerCase()).filter((a) => a !== ''),
      raw: line,
    };
  }
  return out;
}

export async function call(
  f: ApiFixture,
  req: {
    method: string;
    url: string;
    body?: unknown;
    cookies?: { user?: string; admin?: string };
    origin?: string | null;
    host?: string;
    remoteAddress?: string;
    headers?: Record<string, string>;
  },
): Promise<Res> {
  const headers: Record<string, string> = { ...req.headers, host: req.host ?? req.headers?.host ?? 'localhost:4000' };
  const pairs: string[] = [];
  if (req.cookies?.user !== undefined) pairs.push(`dt_user_session=${req.cookies.user}`);
  if (req.cookies?.admin !== undefined) pairs.push(`dt_admin_session=${req.cookies.admin}`);
  if (pairs.length > 0) headers.cookie = pairs.join('; ');
  if (typeof req.origin === 'string') headers.origin = req.origin;
  if (req.body !== undefined) headers['content-type'] = 'application/json';
  const res = await f.app.getHttpAdapter().getInstance().inject({
    method: req.method as any,
    url: req.url,
    payload: req.body as any,
    headers,
    remoteAddress: req.remoteAddress,
  });
  let json: any;
  try { json = res.body === '' ? undefined : JSON.parse(res.body); } catch { json = undefined; }
  return {
    status: res.statusCode,
    headers: res.headers as Res['headers'],
    json,
    text: res.body,
    cookies: parseSetCookie(res.headers['set-cookie'] as string | string[] | undefined),
  };
}

export async function webSignIn(
  f: ApiFixture,
  account: { email: string; password: string },
  audience: 'user' | 'admin',
): Promise<string> {
  const name = audience === 'user' ? 'dt_user_session' : 'dt_admin_session';
  const res = await call(f, { method: 'POST', url: audience === 'user' ? '/auth/session' : '/admin/session', body: { email: account.email, password: account.password } });
  const cookie = res.cookies[name];
  if (res.status !== 200 || !cookie) throw new Error(`webSignIn(${audience}) failed: status ${res.status}, code ${res.json?.code}, cookie ${cookie ? 'present' : 'missing'}`);
  return cookie.value;
}
