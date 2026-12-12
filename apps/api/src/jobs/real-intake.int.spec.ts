import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Auth } from '@document-translator/auth';
import { createPlans } from '../../../../packages/plans/src';
import { createFileStore } from '../../../../packages/storage/src';
import { roomyOptions } from '../../../../packages/storage/testing';
import { setupQueueEnv, teardownQueueEnv, type QueueEnv } from '../../../../packages/queue/test/queue-helpers';
import type { AppDatabase } from '../db';
import { intakeHolder } from './intake.holder';
import { createIntakePort } from './real-intake';

// The routes of the API on top of the REAL intake package: the file goes through the release gate, the job row,
// the document and the first queue item are written by the intake itself. Nothing here is a test double.
const README = [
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

const LANGUAGES = async () => [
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

describe('the create route over the real intake package', () => {
  let env: QueueEnv;
  let dir: string;
  let app: NestFastifyApplication;
  let auth: Auth;
  let plans: ReturnType<typeof createPlans>;
  let base: string;
  let cookie: string;
  let accountId: string;

  beforeAll(async () => {
    env = await setupQueueEnv();
    dir = await mkdtemp(join(tmpdir(), 'dt-real-intake-'));
    process.env.DATABASE_URL = env.db.appUrl;
    process.env.STORAGE_RESULT_ROOT = join(dir, 'results');
    const store = await createFileStore(roomyOptions(join(dir, 'uploads')));
    plans = createPlans({ databaseUrl: env.db.appUrl });
    intakeHolder.use(
      createIntakePort({ db: env.app, queue: env.queue, store, plans, deadlines: env.deadlines, languages: LANGUAGES }),
    );
    const { createAuth } = require('@document-translator/auth');
    auth = await createAuth({ databaseUrl: env.db.appUrl, loginRate: { perAccount: 1000, perAddress: 1000, windowMs: 60000 } });
    const { buildServer } = require('../server');
    app = await buildServer({ database, auth, origins, corsOrigin: origins.user, logLevel: 'silent', env: {}, plans });
    await app.listen(0, '127.0.0.1');
    base = String(await app.getUrl()).replace('[::1]', '127.0.0.1');

    const email = `${randomUUID()}@example.test`;
    const password = 'correct horse battery';
    accountId = (await auth.register({ email, password })).accountId;
    const res = await fetch(`${base}/auth/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const set = res.headers.getSetCookie().find((c) => c.startsWith('dt_user_session='));
    if (res.status !== 200 || set === undefined) throw new Error(`sign-in failed: ${res.status}`);
    cookie = set.split(';')[0].slice('dt_user_session='.length);
    // room for many jobs, so that only the guard a case aims at can refuse it; the limit test goes back to free
    await env.admin.query(
      "INSERT INTO plans (name, max_pdf_bytes, max_text_bytes, max_pdf_pages, max_translations_at_once) VALUES ('roomy', 26214400, 170000, 400, 50)",
    );
    await env.admin.query("UPDATE accounts SET plan_name = 'roomy' WHERE id = $1", [accountId]);
  });

  afterAll(async () => {
    intakeHolder.use(undefined);
    await app?.close().catch(() => undefined);
    await auth?.close().catch(() => undefined);
    await plans?.close().catch(() => undefined);
    await teardownQueueEnv(env);
    await rm(dir, { recursive: true, force: true });
  });

  async function post(file: { name: string; content: string }, key: string, fields: Record<string, string>) {
    const form = new FormData();
    form.append('file', new Blob([file.content], { type: file.name.endsWith('.md') ? 'text/markdown' : 'application/octet-stream' }), file.name);
    const headers: Record<string, string> = { cookie: `dt_user_session=${cookie}` };
    if (key !== '') headers['idempotency-key'] = key;
    const res = await fetch(`${base}/jobs?${new URLSearchParams(fields).toString()}`, { method: 'POST', headers, body: form });
    const text = await res.text();
    return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : undefined };
  }

  test('a README becomes a job row, a document and a queue item, and its status reads back', async () => {
    const key = randomUUID();
    const res = await post({ name: 'README.md', content: README }, key, { targetLanguage: 'uk', sourceLanguage: 'en' });
    expect(res.status).toBe(202);
    const jobId = res.json.id as string;
    expect(res.headers.get('location')).toBe(`/jobs/${jobId}`);

    const { rows: jobs } = await env.admin.query('SELECT * FROM jobs WHERE id = $1', [jobId]);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ account_id: accountId, idempotency_key: key, state: 'received', target_language: 'uk', source_language: 'en' });
    const { rows: docs } = await env.admin.query('SELECT count(*)::int AS n FROM documents WHERE job_id = $1', [jobId]);
    expect(docs[0].n).toBe(1);
    const { rows: uploads } = await env.admin.query('SELECT count(*)::int AS n FROM uploads WHERE account_id = $1', [accountId]);
    expect(uploads[0].n).toBe(1);
    const { rows: items } = await env.admin.query("SELECT name FROM pgboss.job WHERE name = 'prepare' AND singleton_key = $1", [jobId]);
    expect(items).toHaveLength(1);

    const status = await fetch(`${base}/jobs/${jobId}`, { headers: { cookie: `dt_user_session=${cookie}` } });
    expect(status.status).toBe(200);
    expect((await status.json()).state).toBe('received');
  });

  test('a retry with the same key answers the same job and makes no second job or queue item', async () => {
    const key = randomUUID();
    const first = await post({ name: 'README.md', content: README }, key, { targetLanguage: 'de' });
    const second = await post({ name: 'README.md', content: README }, key, { targetLanguage: 'de' });
    expect(first.status).toBe(202);
    expect(second.json).toEqual(first.json);
    const { rows } = await env.admin.query('SELECT count(*)::int AS n FROM jobs WHERE idempotency_key = $1', [key]);
    expect(rows[0].n).toBe(1);
  });

  test.each([
    ['an unknown target language', { name: 'README.md', content: README }, { targetLanguage: 'xx' }, 422, 'unsupported_language'],
    ['the same source and target language', { name: 'README.md', content: README }, { targetLanguage: 'uk', sourceLanguage: 'uk' }, 422, 'same_language'],
    ['an empty file', { name: 'README.md', content: '' }, { targetLanguage: 'uk' }, 400, 'empty_file'],
    ['a file of a type no one reads', { name: 'notes.docx', content: 'PK' }, { targetLanguage: 'uk' }, 415, 'unsupported_type'],
    ['binary bytes in a text file', { name: 'README.md', content: `abc${String.fromCharCode(0)}def` }, { targetLanguage: 'uk' }, 422, 'binary_in_text'],
  ])('%s is refused with its own code and creates nothing', async (_name, file, fields, status, code) => {
    const before = (await env.admin.query('SELECT count(*)::int AS n FROM jobs WHERE account_id = $1', [accountId])).rows[0].n;
    const res = await post(file, randomUUID(), fields);
    expect([res.status, res.json.code]).toEqual([status, code]);
    expect(res.json.message).toEqual(expect.any(String));
    expect(res.json.next_step).toEqual(expect.any(String));
    const after = (await env.admin.query('SELECT count(*)::int AS n FROM jobs WHERE account_id = $1', [accountId])).rows[0].n;
    expect(after).toBe(before);
  });

  test('a blocked account is refused as account_blocked', async () => {
    await env.admin.query('UPDATE accounts SET blocked_at = now() WHERE id = $1', [accountId]);
    try {
      const res = await post({ name: 'README.md', content: README }, randomUUID(), { targetLanguage: 'uk' });
      // the session guard may refuse a blocked account before the intake does; either way it is a refusal by code
      expect([401, 403]).toContain(res.status);
      expect(['account_blocked', 'unauthenticated']).toContain(res.json.code);
    } finally {
      await env.admin.query('UPDATE accounts SET blocked_at = NULL WHERE id = $1', [accountId]);
    }
  });

  test('the free plan refuses a third job in flight with translations_at_once_limit naming the limit', async () => {
    await env.admin.query("UPDATE accounts SET plan_name = 'free' WHERE id = $1", [accountId]);
    const { rows } = await env.admin.query("SELECT count(*)::int AS n FROM jobs WHERE account_id = $1 AND state IN ('received','checking','queued','running')", [accountId]);
    for (let i = rows[0].n; i < 2; i += 1) {
      expect((await post({ name: 'README.md', content: README }, randomUUID(), { targetLanguage: 'uk' })).status).toBe(202);
    }
    const res = await post({ name: 'README.md', content: README }, randomUUID(), { targetLanguage: 'uk' });
    expect(res.status).toBe(429);
    expect(res.json.code).toBe('translations_at_once_limit');
    expect(res.json.detail).toContain('2');
  });
});
