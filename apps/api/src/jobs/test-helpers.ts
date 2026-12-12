import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Auth } from '@document-translator/auth';
import { createFileStore, newStorageKey, type FileStore } from '@document-translator/storage';
import type { AppDatabase } from '../db';
import { startPlansFixture, type PlansFixture } from '../../../../packages/plans/testing';
import { intakeHolder } from './intake.holder';
import type { IntakeAccount, IntakePort, IntakeRefusal, JobListPage, OutputDescriptor, SubmitRequest } from './intake.port';

export interface Account { accountId: string; email: string; password: string; cookie: string }

/** The stand-in for the intake package: it stores uploads on a real file store and writes real job rows. */
export class FakeIntake implements IntakePort {
  readonly uploads = new Map<string, { accountId: string; bytes: Buffer; name: string; type: string }>();
  readonly jobs = new Map<string, { accountId: string; outputKey?: string; outputName?: string }>();
  readonly calls = { submit: 0, receiveUpload: 0 };
  readonly requests: { request: SubmitRequest; key: string }[] = [];
  cancelled: string[] = [];

  constructor(
    private readonly fixture: PlansFixture,
    private readonly results: FileStore,
  ) {}

  async receiveUpload(account: IntakeAccount, stream: Readable, name: string, type: string) {
    this.calls.receiveUpload += 1;
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    const uploadId = randomUUID();
    this.uploads.set(uploadId, { accountId: account.accountId, bytes: Buffer.concat(chunks), name, type });
    return { uploadId };
  }

  async submit(account: IntakeAccount, request: SubmitRequest, key: string): Promise<{ jobId: string } | IntakeRefusal> {
    this.calls.submit += 1;
    this.requests.push({ request, key });
    const upload = request.source.kind === 'upload' ? this.uploads.get(request.source.uploadId) : undefined;
    if (upload === undefined || upload.accountId !== account.accountId) {
      return { refusal: { code: 'invalid_input', detail: 'The upload does not exist for this account.' } };
    }
    const client = await this.fixture.appClient();
    // admitJob throws the plan's limit refusal exactly as the real intake would.
    const jobId = await this.fixture.admitAndInsert(client, account.accountId);
    this.jobs.set(jobId, { accountId: account.accountId });
    return { jobId };
  }

  /** The worker's part: the job runs to the end and its output is stored. */
  async finish(jobId: string, output: Buffer, filename: string): Promise<void> {
    const key = newStorageKey();
    await this.results.put(key, Readable.from([output]));
    const job = this.jobs.get(jobId);
    if (job === undefined) throw new Error('unknown job');
    job.outputKey = key.value;
    job.outputName = filename;
    await this.fixture.moveJob(jobId, 'succeeded');
  }

  async getOutput(account: IntakeAccount, jobId: string, as?: string): Promise<OutputDescriptor | IntakeRefusal> {
    const job = this.jobs.get(jobId);
    if (job === undefined || job.accountId !== account.accountId || job.outputKey === undefined) {
      return { refusal: { code: 'job_not_found', detail: 'No output for this job.' } };
    }
    if (as !== undefined && as !== 'md') {
      return { refusal: { code: 'unsupported_rendition', detail: `No rendition is named "${as}".` } };
    }
    return { storageKey: job.outputKey, filename: job.outputName ?? 'out.md', contentType: 'text/markdown; charset=utf-8' };
  }

  async listJobs(account: IntakeAccount, page: { limit: number; cursor?: string }): Promise<JobListPage> {
    const mine = [...this.jobs.entries()].filter(([, j]) => j.accountId === account.accountId).map(([id]) => id);
    return { items: mine.slice(0, page.limit).map((id) => ({ id, state: 'received', createdAt: new Date().toISOString() })), total: mine.length };
  }

  async cancelJob(account: IntakeAccount, jobId: string): Promise<{ cancelled: true } | IntakeRefusal> {
    const job = this.jobs.get(jobId);
    if (job === undefined || job.accountId !== account.accountId) return { refusal: { code: 'job_not_found' } };
    this.cancelled.push(jobId);
    return { cancelled: true };
  }
}

export interface JobsFixture {
  fixture: PlansFixture;
  app: NestFastifyApplication;
  auth: Auth;
  intake: FakeIntake;
  baseUrl: string;
  register(): Promise<Account>;
  http(method: string, path: string, init?: { cookie?: string; headers?: Record<string, string>; body?: BodyInit }): Promise<{ status: number; headers: Headers; text: string; json: any; bytes: Buffer }>;
  upload(cookie: string, name: string, content: Buffer | string, type?: string): Promise<{ status: number; json: any; headers: Headers }>;
  create(cookie: string, uploadId: string, key?: string, extra?: Record<string, unknown>): ReturnType<JobsFixture['http']>;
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

async function quietly(work: () => Promise<unknown>): Promise<void> {
  try { await work(); } catch { /* closing twice is fine */ }
}

export async function startJobsFixture(): Promise<JobsFixture> {
  const fixture = await startPlansFixture();
  const dir = await mkdtemp(join(tmpdir(), 'dt-jobs-'));
  process.env.DATABASE_URL = fixture.db.appUrl;
  process.env.STORAGE_RESULT_ROOT = join(dir, 'results');
  const results = await createFileStore({ root: join(dir, 'results'), freeSpaceFloorBytes: 1, freeSpaceFloorPercent: 0 });
  const intake = new FakeIntake(fixture, results);
  intakeHolder.use(intake);

  const { createAuth } = require('@document-translator/auth');
  const auth: Auth = await createAuth({ databaseUrl: fixture.db.appUrl, loginRate: { perAccount: 1000, perAddress: 1000, windowMs: 60000 } });
  const { buildServer } = require('../server');
  const app: NestFastifyApplication = await buildServer({
    database, auth, origins, corsOrigin: `${origins.user},${origins.admin}`, logLevel: 'silent', env: {}, plans: fixture.plans,
  });
  await app.listen(0, '127.0.0.1');
  const baseUrl = String(await app.getUrl()).replace('[::1]', '127.0.0.1');

  const fx: JobsFixture = {
    fixture, app, auth, intake, baseUrl,
    async http(method, path, init = {}) {
      const headers: Record<string, string> = { ...(init.headers ?? {}) };
      if (init.cookie !== undefined) headers.cookie = `dt_user_session=${init.cookie}`;
      const res = await fetch(baseUrl + path, { method, headers, body: init.body });
      const bytes = Buffer.from(await res.arrayBuffer());
      const text = bytes.toString('utf8');
      let json: any;
      try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
      return { status: res.status, headers: res.headers, text, json, bytes };
    },
    async register() {
      const email = `${randomUUID()}@example.test`;
      const password = 'correct horse battery';
      const { accountId } = await auth.register({ email, password });
      const res = await fx.http('POST', '/auth/session', { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
      const setCookie = res.headers.getSetCookie().find((c) => c.startsWith('dt_user_session='));
      if (res.status !== 200 || setCookie === undefined) throw new Error('sign-in failed: ' + res.status);
      return { accountId, email, password, cookie: setCookie.split(';')[0].slice('dt_user_session='.length) };
    },
    async upload(cookie, name, content, type = 'text/markdown') {
      const form = new FormData();
      form.append('file', new Blob([content], { type }), name);
      const res = await fx.http('POST', '/uploads', { cookie, body: form });
      return { status: res.status, json: res.json, headers: res.headers };
    },
    create(cookie, uploadId, key = randomUUID(), extra = {}) {
      return fx.http('POST', '/jobs', {
        cookie,
        headers: { 'content-type': 'application/json', ...(key === '' ? {} : { 'idempotency-key': key }) },
        body: JSON.stringify({ uploadId, targetLanguage: 'uk', ...extra }),
      });
    },
    async stop() {
      intakeHolder.use(undefined);
      await quietly(() => app.close());
      await quietly(() => auth.close());
      await quietly(() => fixture.stop());
      await quietly(() => rm(dir, { recursive: true, force: true }));
    },
  };
  return fx;
}
