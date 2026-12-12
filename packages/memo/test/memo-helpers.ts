import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawn } from 'child_process';
import type { ChildProcess } from 'child_process';
import type { Client } from 'pg';
import { connect, migratedDatabase } from '../../db/test/helpers/database';
import type { TestDb } from '../../db/test/helpers/database';
import { insertJob } from '../../db/test/helpers/rows';
import { createDbClient } from '../../db/src';
import { loadDeadlines } from '../../config/src';
import { declareStages } from '../../ledger/test/ledger-helpers';
import { startStubEngine, DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM } from '../../engine/src/testing/stub-engine';
import type { StubEngine } from '../../engine/src/testing/stub-engine';
import { createEngineAdapter } from '../../engine/src/adapter';
import type { FlowDeps } from './caller-flow';

export function memoModule(): any {
  return require('../src');
}
export function queueTesting(): any {
  return require('../../queue/testing');
}

export interface MemoRequest {
  engineId: string; imageDigest: string; modelVersion: string; source: string;
  target: string; format: string; glossary: string; text: string;
}

export function makeRequest(over: Partial<MemoRequest> = {}): MemoRequest {
  return {
    engineId: 'libretranslate', imageDigest: DEFAULT_DIGEST, modelVersion: 'libretranslate 1.10.0',
    source: 'en', target: 'uk', format: 'text', glossary: 'no-hint',
    text: 'alpha beta ' + crypto.randomUUID(),
    ...over,
  };
}

export interface MemoEnv {
  db: TestDb; app: any; admin: Client; stub: StubEngine; deadlines: any;
  leaseMs: number; pollMs: number; jobId: string; callLog: string; dir: string; engine: any;
}

async function runAll(steps: Array<() => unknown>): Promise<void> {
  let failed = false;
  let first: unknown;
  for (const step of steps) {
    try {
      await step();
    } catch (err) {
      if (!failed) { failed = true; first = err; }
    }
  }
  if (failed) throw first;
}

export async function setupMemoEnv(opts: { pollMs?: number } = {}): Promise<MemoEnv> {
  let db: TestDb | undefined;
  let app: any;
  let admin: Client | undefined;
  let stub: StubEngine | undefined;
  let dir: string | undefined;
  try {
    db = await migratedDatabase();
    app = createDbClient({ url: db.appUrl, poolSize: 20 });
    admin = await connect(db.migratorUrl);
    declareStages();
    const deadlines = loadDeadlines({
      MEMO_CLAIM_LEASE_S: '3', ENGINE_TIMEOUT_S: '1', ENGINE_RETRIES: '0', ENGINE_BACKOFF_S: '0.5',
    });
    if (deadlines.engineCallNs >= deadlines.base.MEMO_CLAIM_LEASE_S * 1e9) {
      throw new Error('engine call budget must stay below the claim lease');
    }
    const leaseMs = deadlines.base.MEMO_CLAIM_LEASE_S * 1000;
    const pollMs = opts.pollMs ?? 200;
    const jobId = await insertJob(admin);
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-'));
    const callLog = path.join(dir, 'calls.jsonl');
    stub = await startStubEngine();
    const engine = createEngineAdapter({
      baseUrl: stub.url,
      imageDigest: DEFAULT_DIGEST,
      modelsChecksum: DEFAULT_MODELS_CHECKSUM,
      timeoutMs: deadlines.base.ENGINE_TIMEOUT_S * 1000,
      retries: deadlines.base.ENGINE_RETRIES,
    });
    return { db, app, admin, stub, deadlines, leaseMs, pollMs, jobId, callLog, dir, engine };
  } catch (err) {
    const made = { db, app, admin, stub, dir };
    await runAll([
      () => made.stub?.close(),
      () => made.app?.$disconnect(),
      () => made.admin?.end(),
      () => made.db?.drop(),
      () => made.dir && fs.rmSync(made.dir, { recursive: true, force: true }),
    ]).catch(() => undefined);
    throw err;
  }
}

export async function teardownMemoEnv(env: MemoEnv | undefined): Promise<void> {
  if (!env) return;
  await runAll([
    () => env.stub.close(),
    () => env.app.$disconnect(),
    () => env.admin.end(),
    () => env.db.drop(),
    () => fs.rmSync(env.dir, { recursive: true, force: true }),
  ]);
}

export interface MemoHandle { memo: any; app: any; close(): Promise<void> }

export function openMemo(
  env: MemoEnv,
  opts: { poolSize?: number; leaseMs?: number; pollMs?: number } = {},
): MemoHandle {
  const app = createDbClient({ url: env.db.appUrl, poolSize: opts.poolSize ?? 20 });
  const memo = memoModule().createMemo({
    db: app,
    leaseMs: opts.leaseMs ?? env.leaseMs,
    pollIntervalMs: opts.pollMs ?? env.pollMs,
  });
  return { memo, app, close: () => app.$disconnect() };
}

export function flowDeps(env: MemoEnv, handle: MemoHandle): FlowDeps {
  return { memo: handle.memo, app: handle.app, engine: env.engine, jobId: env.jobId, callLog: env.callLog };
}

export function inFenced<T>(app: any, fn: (f: any) => Promise<T>): Promise<T> {
  return app.$transaction((tx: any) => fn(queueTesting().makeFencedTx(tx)), { timeout: 30000, maxWait: 30000 });
}

async function selectAll(env: MemoEnv, table: string, key?: string): Promise<any[]> {
  const res = key === undefined
    ? await env.admin.query('SELECT * FROM ' + table)
    : await env.admin.query('SELECT * FROM ' + table + ' WHERE key = $1', [key]);
  return res.rows;
}
export async function memoRows(env: MemoEnv, key?: string): Promise<any[]> {
  return selectAll(env, 'translation_memo', key);
}
export async function claimRows(env: MemoEnv, key?: string): Promise<any[]> {
  return selectAll(env, 'translation_memo_claim', key);
}

export async function ledgerCounts(env: MemoEnv, subjectId: string): Promise<{ reserved: number; settled: number }> {
  const res = await env.admin.query(
    'SELECT event, count(*)::int AS n FROM ledger_events WHERE job_id = $1 AND subject_id = $2 GROUP BY event',
    [env.jobId, subjectId],
  );
  const n = (event: string): number => res.rows.find((r: any) => r.event === event)?.n ?? 0;
  return { reserved: n('reserved'), settled: n('settled') };
}

export async function idleInTransaction(env: MemoEnv): Promise<number> {
  const res = await env.admin.query(
    "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND state LIKE 'idle in transaction%'",
    [env.db.name],
  );
  return res.rows[0].n;
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function within<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out: ' + label)), ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

export function track<T>(promise: Promise<T>): { isDone(): boolean; value(): T | undefined; error(): unknown; promise: Promise<T> } {
  let done = false;
  let val: T | undefined;
  let err: unknown;
  promise.then((v) => { done = true; val = v; }, (e) => { done = true; err = e; });
  return { isDone: () => done, value: () => val, error: () => err, promise };
}

export interface Recorded { pid: number; startTicks: string }

function readStartTicks(pid: number): string {
  const stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8');
  return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
}
export function recordProcess(pid: number): Recorded {
  return { pid, startTicks: readStartTicks(pid) };
}
export function killRecorded(rec: Recorded): void {
  if (readStartTicks(rec.pid) !== rec.startTicks) throw new Error('process identity changed');
  process.kill(rec.pid, 'SIGKILL');
}

export interface ChildHandle {
  child: ChildProcess; recorded: Recorded; events: any[]; exited: Promise<number | null>;
  next(ev: string, timeoutMs?: number): Promise<any>;
  send(line: string): void;
}

export function spawnChild(env: MemoEnv, mode: 'burst' | 'hold' | 'write', params: Record<string, unknown>): ChildHandle {
  // child-resolve.js maps the workspace packages to their sources (the jest moduleNameMapper), so the child loads
  // them without a build, as the jest run does.
  const child = spawn(process.execPath, ['-r', '@swc-node/register', '-r', path.resolve(__dirname, 'child-resolve.js'), path.resolve(__dirname, 'memo-child.ts')], {
    cwd: path.resolve(__dirname, '../../..'),
    env: {
      ...process.env, NODE_OPTIONS: '', DATABASE_URL: env.db.appUrl, STUB_URL: env.stub.url,
      CALL_LOG: env.callLog, JOB_ID: env.jobId, LEASE_MS: String(env.leaseMs), POLL_MS: String(env.pollMs),
      TIMEOUT_MS: String(env.deadlines.base.ENGINE_TIMEOUT_S * 1000),
      RETRIES: String(env.deadlines.base.ENGINE_RETRIES), MODE: mode, PARAMS: JSON.stringify(params),
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const recorded = recordProcess(child.pid!);
  const events: any[] = [];
  const waiters = new Set<() => void>();
  const wake = (): void => { for (const w of [...waiters]) w(); };
  let stderr = '';
  let buf = '';
  let closed = false;
  child.stderr!.setEncoding('utf8');
  child.stderr!.on('data', (chunk: string) => { stderr += chunk; });
  child.stdout!.setEncoding('utf8');
  child.stdout!.on('data', (chunk: string) => {
    buf += chunk;
    let i = buf.indexOf('\n');
    while (i >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      try { if (line) events.push(JSON.parse(line)); } catch { /* not an event line */ }
      i = buf.indexOf('\n');
    }
    wake();
  });
  const exited = new Promise<number | null>((resolve) => {
    child.on('close', (code) => { closed = true; wake(); resolve(code); });
  });
  const next = (ev: string, timeoutMs = 60000): Promise<any> => new Promise<any>((resolve, reject) => {
    const finish = (fn: () => void): void => { clearTimeout(timer); waiters.delete(check); fn(); };
    const check = (): void => {
      const hit = events.find((e) => e && e.ev === ev);
      if (hit) finish(() => resolve(hit));
      else if (closed) finish(() => reject(new Error('child exited before ' + ev + ': ' + stderr)));
    };
    const timer = setTimeout(() => finish(() => reject(new Error('timed out waiting for ' + ev + ': ' + stderr))), timeoutMs);
    waiters.add(check);
    check();
  });
  return { child, recorded, events, next, send: (line: string) => { child.stdin!.write(line + '\n'); }, exited };
}
