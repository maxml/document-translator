import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Auth } from '@document-translator/auth';
import type { AppDatabase } from '../db';
import type { Plans } from '../../../../packages/plans/src';
import { startPlansFixture, type PlansFixture } from '../../../../packages/plans/testing';

export type SettingsAccount = { accountId: string; email: string; password: string };
export type HttpResult = { status: number; json: any; text: string };
export interface SettingsFixture {
  fixture: PlansFixture;
  auth: Auth;
  app: NestFastifyApplication;
  register(email?: string): Promise<SettingsAccount>;
  signInCookie(account: SettingsAccount): Promise<string>;
  get(cookie?: string, url?: string): Promise<HttpResult>;
  send(method: string, url: string, cookie: string, body?: unknown): Promise<{ status: number; json: any }>;
  restart(): Promise<void>;
  stop(): Promise<void>;
}

const origins = { user: 'http://localhost:3000', admin: 'http://localhost:3100' };
const database = {
  connect: async () => undefined,
  disconnect: async () => undefined,
  ping: async () => 'ok',
  listUsers: async () => [],
  createUser: async () => { throw new Error('createUser must not run in tests'); },
} as unknown as AppDatabase;

function parse(text: string): any {
  try { return text ? JSON.parse(text) : undefined; } catch { return undefined; }
}

async function quietly(work: () => Promise<unknown>): Promise<void> {
  try { await work(); } catch { /* closing twice or after a failure is fine */ }
}

async function inject(app: NestFastifyApplication, method: string, url: string, cookie?: string, body?: unknown) {
  const headers: Record<string, string> = { host: 'localhost:4000' };
  if (cookie !== undefined) headers.cookie = `dt_user_session=${cookie}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const res = await app.getHttpAdapter().getInstance().inject({ method: method as 'GET', url, payload, headers });
  return { status: res.statusCode, json: parse(res.body), text: res.body, headers: res.headers };
}

async function makeAuth(databaseUrl: string): Promise<Auth> {
  const { createAuth } = require('@document-translator/auth');
  return createAuth({ databaseUrl, loginRate: { perAccount: 1000, perAddress: 1000, windowMs: 60000 } });
}

async function build(auth: Auth, plans: Plans): Promise<NestFastifyApplication> {
  const { buildServer } = require('../server');
  const app: NestFastifyApplication = await buildServer({ database, auth, origins, corsOrigin: `${origins.user},${origins.admin}`, logLevel: 'silent', env: {}, plans });
  await app.init();
  return app;
}

export async function startSettingsFixture(): Promise<SettingsFixture> {
  const fixture = await startPlansFixture();
  let ownPlans: Plans = fixture.plans;
  const auth = await makeAuth(fixture.db.appUrl);
  const app = await build(auth, ownPlans);
  const fx: SettingsFixture = {
    fixture, auth, app,
    async register(email = `${randomUUID()}@example.test`) {
      const password = 'correct horse battery';
      const result = await fx.auth.register({ email, password });
      return { accountId: result.accountId, email, password };
    },
    async signInCookie(account) {
      const res = await inject(fx.app, 'POST', '/auth/session', undefined, { email: account.email, password: account.password });
      const raw = res.headers['set-cookie'];
      const pairs = (Array.isArray(raw) ? raw : raw === undefined ? [] : [String(raw)]).map((c) => c.split(';')[0]);
      const pair = pairs.find((c) => c.startsWith('dt_user_session='));
      if (res.status !== 200 || pair === undefined) throw new Error('sign-in failed: ' + res.status);
      return pair.slice('dt_user_session='.length);
    },
    async get(cookie, url = '/account/settings') {
      const { status, json, text } = await inject(fx.app, 'GET', url, cookie);
      return { status, json, text };
    },
    async send(method, url, cookie, body) {
      const { status, json } = await inject(fx.app, method, url, cookie, body);
      return { status, json };
    },
    async restart() {
      await fx.app.close();
      await fx.auth.close();
      await ownPlans.close();
      const { createPlans } = require('../../../../packages/plans/src');
      ownPlans = createPlans({ databaseUrl: fixture.db.appUrl });
      fx.auth = await makeAuth(fixture.db.appUrl);
      fx.app = await build(fx.auth, ownPlans);
    },
    async stop() {
      await quietly(() => fx.app.close());
      await quietly(() => fx.auth.close());
      await quietly(() => ownPlans.close());
      await fixture.stop();
    },
  };
  return fx;
}
