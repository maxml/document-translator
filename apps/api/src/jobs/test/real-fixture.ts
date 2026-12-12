import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Auth } from '@document-translator/auth';
import { createPlans } from '../../../../../packages/plans/src';
import { createFileStore } from '../../../../../packages/storage/src';
import { roomyOptions } from '../../../../../packages/storage/testing';
import { setupQueueEnv, teardownQueueEnv, type QueueEnv } from '../../../../../packages/queue/test/queue-helpers';
import type { AppDatabase } from '../../db';
import { intakeHolder } from '../intake.holder';
import { createIntakePort } from '../real-intake';

/** A README the real intake accepts: Markdown with headings, code, a list, a link and a quote. */
export const README = [
  '# Tidy Tray',
  '',
  'Tidy Tray is a small command line tool that sorts the files in a download folder by type and date.',
  '',
  '## Install',
  '',
  '```sh',
  'npm install --global tidy-tray',
  '```',
  '',
  '- Use `--dry-run` to see what would move without moving anything.',
  '- See the [configuration guide](https://example.test/docs/config) for every option.',
  '',
  '> Note: the tool never deletes a file.',
  '',
].join('\n');

export const LANGUAGES = async () => [
  { code: 'en', name: 'English', targets: ['uk', 'de'] },
  { code: 'uk', name: 'Ukrainian', targets: ['en'] },
];

const origins = { user: 'http://localhost:3000', admin: 'http://localhost:3100' };
const database = {
  connect: async () => undefined,
  disconnect: async () => undefined,
  ping: async () => 'ok',
  listUsers: async () => [],
  createUser: async () => {
    throw new Error('createUser must not run in tests');
  },
} as unknown as AppDatabase;

export interface RealFixtureOptions {
  /** The environment the server reads its multipart cap from (UPLOAD_MAX_BYTES). */
  env?: Record<string, string>;
  languages?: () => Promise<{ code: string; name: string; targets: string[] }[]>;
  /** Replaces the roomy file store options, for example to give the volume no free space. */
  storeOptions?: object;
}

export interface RealFixture {
  env: QueueEnv;
  base: string;
  cookie: string;
  accountId: string;
  uploadRoot: string;
  /** The store the intake writes the uploaded files to. */
  store: Awaited<ReturnType<typeof createFileStore>>;
  /** The store the translated files are read from (the result root). */
  resultStore: Awaited<ReturnType<typeof createFileStore>>;
  /** The files under the upload root, without the store's own bookkeeping directory. */
  storedFiles(): Promise<string[]>;
  counts(): Promise<{ jobs: number; uploads: number; documents: number; queue: number }>;
  post(
    file: { name: string; content: string | Buffer },
    key: string,
    fields: Record<string, string>,
  ): Promise<{ status: number; headers: Headers; json: any }>;
  stop(): Promise<void>;
}

/** The routes of the API on top of the REAL intake package: the file goes through the release gate and the rows are written by the intake itself. */
export async function startRealFixture(options: RealFixtureOptions = {}): Promise<RealFixture> {
  const env = await setupQueueEnv();
  const dir = await mkdtemp(join(tmpdir(), 'dt-real-intake-'));
  process.env.DATABASE_URL = env.db.appUrl;
  process.env.STORAGE_RESULT_ROOT = join(dir, 'results');
  const uploadRoot = join(dir, 'uploads');
  const store = await createFileStore({ ...roomyOptions(uploadRoot), ...(options.storeOptions ?? {}) });
  const plans = createPlans({ databaseUrl: env.db.appUrl });
  const resultStore = await createFileStore(roomyOptions(join(dir, 'results')));
  intakeHolder.use(
    createIntakePort({
      db: env.app,
      queue: env.queue,
      store,
      resultStore,
      plans,
      deadlines: env.deadlines,
      languages: options.languages ?? LANGUAGES,
    }),
  );
  const { createAuth } = require('@document-translator/auth');
  const auth: Auth = await createAuth({ databaseUrl: env.db.appUrl, loginRate: { perAccount: 1000, perAddress: 1000, windowMs: 60000 } });
  const { buildServer } = require('../../server');
  const app: NestFastifyApplication = await buildServer({
    database,
    auth,
    origins,
    corsOrigin: origins.user,
    logLevel: 'silent',
    env: options.env ?? {},
    plans,
  });
  await app.listen(0, '127.0.0.1');
  const base = String(await app.getUrl()).replace('[::1]', '127.0.0.1');

  const email = `${randomUUID()}@example.test`;
  const password = 'correct horse battery';
  const accountId: string = (await auth.register({ email, password })).accountId;
  const res = await fetch(`${base}/auth/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const set = res.headers.getSetCookie().find((c) => c.startsWith('dt_user_session='));
  if (res.status !== 200 || set === undefined) throw new Error(`sign-in failed: ${res.status}`);
  const cookie = set.split(';')[0]!.slice('dt_user_session='.length);
  // room for many jobs, so that only the guard a case aims at can refuse it; the limit test goes back to free
  await env.admin.query(
    "INSERT INTO plans (name, max_pdf_bytes, max_text_bytes, max_pdf_pages, max_translations_at_once) VALUES ('roomy', 26214400, 170000, 400, 50)",
  );
  await env.admin.query("UPDATE accounts SET plan_name = 'roomy' WHERE id = $1", [accountId]);

  return {
    env,
    base,
    cookie,
    accountId,
    uploadRoot,
    store,
    resultStore,
    async storedFiles() {
      const out: string[] = [];
      const walk = async (path: string): Promise<void> => {
        for (const entry of await readdir(path, { withFileTypes: true })) {
          if (entry.name === '.nest-storage') continue;
          if (entry.isDirectory()) await walk(join(path, entry.name));
          else out.push(join(path, entry.name));
        }
      };
      await walk(uploadRoot);
      return out;
    },
    async counts() {
      const one = async (sql: string): Promise<number> => (await env.admin.query(sql, [accountId])).rows[0].n;
      return {
        jobs: await one('SELECT count(*)::int AS n FROM jobs WHERE account_id = $1'),
        uploads: await one('SELECT count(*)::int AS n FROM uploads WHERE account_id = $1'),
        documents: await one('SELECT count(*)::int AS n FROM documents d JOIN jobs j ON j.id = d.job_id WHERE j.account_id = $1'),
        queue: await one("SELECT count(*)::int AS n FROM pgboss.job q JOIN jobs j ON j.id::text = q.singleton_key WHERE j.account_id = $1"),
      };
    },
    async post(file, key, fields) {
      const form = new FormData();
      form.append('file', new Blob([file.content], { type: file.name.endsWith('.md') ? 'text/markdown' : 'application/octet-stream' }), file.name);
      const headers: Record<string, string> = { cookie: `dt_user_session=${cookie}` };
      if (key !== '') headers['idempotency-key'] = key;
      const response = await fetch(`${base}/jobs?${new URLSearchParams(fields).toString()}`, { method: 'POST', headers, body: form });
      const text = await response.text();
      return { status: response.status, headers: response.headers, json: text ? JSON.parse(text) : undefined };
    },
    async stop() {
      intakeHolder.use(undefined);
      await app.close().catch(() => undefined);
      await auth.close().catch(() => undefined);
      await plans.close().catch(() => undefined);
      await teardownQueueEnv(env);
      await rm(dir, { recursive: true, force: true });
    },
  };
}
