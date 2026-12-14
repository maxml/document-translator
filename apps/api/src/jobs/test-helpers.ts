import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Auth } from '@document-translator/auth';
import { createDbClient, type DbClient } from '@document-translator/db';
import { createFileStore, newStorageKey, type FileStore } from '@document-translator/storage';
import type { AppDatabase } from '../db';
import { startPlansFixture, type PlansFixture } from '../../../../packages/plans/testing';
import { ProblemError } from '../problem';
import type { EdgeLimits } from '../uploads/edge-limits';
import { intakeHolder } from './intake.holder';
import type { IntakeAccount, IntakeFileRequest, IntakePort, IntakeRefusal, IntakeStatus, OutputDescriptor, RecentJob } from './intake.port';
import { listRecentJobs, readStatus } from './real-intake';

export interface Account { accountId: string; email: string; password: string; cookie: string }

/** The stand-in for the intake package: it stores uploads on a real file store and writes real job rows. */
export class FakeIntake implements IntakePort {
  readonly uploads: { accountId: string; bytes: Buffer; name: string; type: string | undefined }[] = [];
  readonly jobs = new Map<string, { accountId: string; outputKey?: string; outputName?: string; outputType?: string }>();
  readonly calls = { submit: 0 };
  readonly keys = new Map<string, { body: string; jobId: string }>();
  /** When set, `submit` waits for it before reading the file. */
  gate: Promise<void> | undefined;
  readonly requests: { request: Omit<IntakeFileRequest, 'stream'>; account: string }[] = [];

  constructor(
    private readonly fixture: PlansFixture,
    private readonly results: FileStore,
    private readonly db: DbClient,
  ) {}

  async submit(account: IntakeAccount, request: IntakeFileRequest): Promise<{ jobId: string; created: boolean }> {
    this.calls.submit += 1;
    const { stream, ...rest } = request;
    this.requests.push({ request: rest, account: account.accountId });
    // A test sets a gate to make the intake stall, as a database or the store can.
    if (this.gate !== undefined) await this.gate;
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    // As the real intake does: the same key with the same request answers the job already made.
    const replayKey = `${account.accountId}|${request.idempotencyKey}`;
    const bodyKey = `${request.declaredName}|${request.targetLanguage}|${request.sourceLanguage ?? ''}|${Buffer.concat(chunks).toString('base64')}`;
    const earlier = this.keys.get(replayKey);
    if (earlier !== undefined) {
      if (earlier.body !== bodyKey) throw new ProblemError('idempotency_conflict', 'The key was used for another request.');
      return { jobId: earlier.jobId, created: false };
    }
    this.uploads.push({ accountId: account.accountId, bytes: Buffer.concat(chunks), name: request.declaredName, type: request.declaredType });
    const client = await this.fixture.appClient();
    // admitJob throws the plan's limit refusal exactly as the real intake would.
    const jobId = await this.fixture.admitAndInsert(client, account.accountId);
    this.jobs.set(jobId, { accountId: account.accountId });
    this.keys.set(replayKey, { body: bodyKey, jobId });
    return { jobId, created: true };
  }

  /** The worker's part: the job runs to the end and its output is stored. */
  async finish(jobId: string, output: Buffer, filename: string, contentType = 'text/markdown; charset=utf-8'): Promise<void> {
    const key = newStorageKey();
    await this.results.put(key, Readable.from([output]));
    const job = this.jobs.get(jobId);
    if (job === undefined) throw new Error('unknown job');
    job.outputKey = key.value;
    job.outputName = filename;
    job.outputType = contentType;
    await this.fixture.moveJob(jobId, 'succeeded');
  }

  /** The worker's part of a PDF job: the document row with the strings its run kept in the source language, and their count. */
  async keepStrings(jobId: string, kept: { items: Array<{ text: string; truncated: boolean }>; omitted: number }): Promise<void> {
    await this.db.$executeRaw`INSERT INTO documents (job_id, kept_source) VALUES (${jobId}::uuid, ${JSON.stringify(kept)}::jsonb)`;
    await this.db.$executeRaw`UPDATE jobs SET low_confidence_count = ${kept.items.length + kept.omitted} WHERE id = ${jobId}::uuid`;
  }

  async getOutput(account: IntakeAccount, jobId: string, as?: string): Promise<OutputDescriptor | IntakeRefusal> {
    const job = this.jobs.get(jobId);
    if (job === undefined || job.accountId !== account.accountId || job.outputKey === undefined) {
      return { refusal: { code: 'job_not_found', detail: 'No output for this job.' } };
    }
    if (as !== undefined && as !== 'md') {
      return { refusal: { code: 'unsupported_rendition', detail: `No rendition is named "${as}".` } };
    }
    return { storageKey: job.outputKey, filename: job.outputName ?? 'out.md', contentType: job.outputType ?? 'text/markdown; charset=utf-8' };
  }

  listRecent(account: IntakeAccount, limit: number): Promise<RecentJob[]> {
    return listRecentJobs(this.db, account.accountId, limit);
  }

  readonly statusCalls:{ account: string; jobId: string }[] = [];

  /** The status of the stored rows, read by the same function the real port uses. */
  async getStatus(account: IntakeAccount, jobId: string): Promise<IntakeStatus | null> {
    this.statusCalls.push({ account: account.accountId, jobId });
    return readStatus(this.db, account.accountId, jobId);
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
  /** One multipart create: the file and its fields in one request, with an Idempotency-Key ('' leaves it out). */
  submit(
    cookie: string,
    file: { name: string; content: Buffer | string; type?: string },
    options?: { key?: string; fields?: Record<string, string> },
  ): ReturnType<JobsFixture['http']>;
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

export async function startJobsFixture(options: { edge?: Partial<EdgeLimits> } = {}): Promise<JobsFixture> {
  const fixture = await startPlansFixture();
  const dir = await mkdtemp(join(tmpdir(), 'dt-jobs-'));
  process.env.DATABASE_URL = fixture.db.appUrl;
  process.env.STORAGE_RESULT_ROOT = join(dir, 'results');
  const results = await createFileStore({ root: join(dir, 'results'), freeSpaceFloorBytes: 1, freeSpaceFloorPercent: 0 });
  const db = createDbClient({ url: fixture.db.appUrl, poolSize: 2 });
  const intake = new FakeIntake(fixture, results, db);
  intakeHolder.use(intake);

  const { createAuth } = require('@document-translator/auth');
  const auth: Auth = await createAuth({ databaseUrl: fixture.db.appUrl, loginRate: { perAccount: 1000, perAddress: 1000, windowMs: 60000 } });
  const { buildServer } = require('../server');
  const app: NestFastifyApplication = await buildServer({
    database, auth, origins, corsOrigin: `${origins.user},${origins.admin}`, logLevel: 'silent', env: {}, plans: fixture.plans,
    ...(options.edge === undefined ? {} : { edge: options.edge }),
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
    submit(cookie, file, options = {}) {
      const form = new FormData();
      form.append('file', new Blob([file.content], { type: file.type ?? 'text/markdown' }), file.name);
      const key = options.key ?? randomUUID();
      const query = new URLSearchParams({ targetLanguage: 'uk', ...(options.fields ?? {}) }).toString();
      return fx.http('POST', `/jobs?${query}`, {
        cookie,
        headers: key === '' ? {} : { 'idempotency-key': key },
        body: form,
      });
    },
    async stop() {
      intakeHolder.use(undefined);
      await quietly(() => app.close());
      await quietly(() => auth.close());
      await quietly(() => db.$disconnect());
      await quietly(() => fixture.stop());
      await quietly(() => rm(dir, { recursive: true, force: true }));
    },
  };
  return fx;
}
