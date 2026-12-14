import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Client } from 'pg';
import { connect, migratedDatabase } from '../../../../../packages/db/test/helpers/database';
import type { TestDb } from '../../../../../packages/db/test/helpers/database';
import { insertJobAt, insertDocument, insertUnit } from '../../../../../packages/db/test/helpers/rows';
import { createDbClient, getJobStatus } from '../../../../../packages/db/src';
import { loadDeadlines } from '../../../../../packages/config/src';

export const FAST: Record<string, string> = {
  QUEUE_EXPIRY_S: '10', QUEUE_SUPERVISION_INTERVAL_S: '2', QUEUE_HEARTBEAT_INTERVAL_S: '3',
  RUN_REAPER_INTERVAL_S: '10', FENCED_TX_OVERHEAD_S: '1', FENCED_TX_ROWS: '50', FENCED_TX_PER_ROW_S: '0.01',
  FENCED_TX_CONNECTION_WAIT_S: '1', STOP_GRACE_PERIOD_S: '4', UNIT_FAILURE_MAX: '3', ITEM_DELIVERY_CAP: '20',
};

export const REPO_ROOT: string = path.resolve(__dirname, '../../../../..');

export interface WorkerEnv {
  db: TestDb; app: any; admin: Client;
  gateDir: string; deadlines: any; boss: any;
}

export type EvLine = { ev: string; at: number; [key: string]: any };
export interface SpawnOptions { entry?: 'fixture' | 'worker' | 'api'; env?: Record<string, string> }
type ExitInfo = { code: number | null; signal: NodeJS.Signals | null; at: number };

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function ignoreErrors(fn: () => unknown): Promise<void> {
  try { await fn(); } catch { /* ignored */ }
}

export async function waitFor<T>(
  read: () => Promise<T | undefined | null | false>,
  opts: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<T> {
  const deadline = Date.now() + (opts.timeoutMs ?? 30000);
  for (;;) {
    const value = await read();
    if (value) return value as T;
    if (Date.now() >= deadline) throw new Error('waitFor timed out');
    await sleep(opts.intervalMs ?? 250);
  }
}

function readStartTicks(pid: number): string | null {
  let text: string;
  try { text = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); } catch { return null; }
  return text.slice(text.lastIndexOf(')') + 1).trim().split(' ')[19] ?? null;
}

export class WorkerProc {
  readonly pid: number;
  readonly startTicks: string;
  events: EvLine[] = [];
  output = '';
  exit: ExitInfo | null = null;
  signalledByTest: NodeJS.Signals | null = null;
  private closed = false;
  private partial = '';
  private waiters = new Set<() => boolean>();

  constructor(child: ChildProcess) {
    if (child.pid === undefined) throw new Error('worker process has no pid');
    this.pid = child.pid;
    this.startTicks = readStartTicks(this.pid) ?? '';
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => this.onStdout(chunk));
    child.stderr?.on('data', (chunk: string) => { this.output += chunk; });
    child.on('exit', (code, signal) => { this.exit = { code, signal, at: Date.now() }; this.wake(); });
    child.on('close', () => { this.closed = true; this.wake(); });
  }

  signal(sig: NodeJS.Signals): void {
    const now = readStartTicks(this.pid);
    if (now === null || now !== this.startTicks) throw new Error(`process ${this.pid} is gone or replaced`);
    process.kill(this.pid, sig);
    this.signalledByTest = sig;
  }

  waitEvent(pred: (e: EvLine) => boolean, timeoutMs = 60000): Promise<EvLine> {
    const tail = (): string => this.output.slice(-2000);
    return this.until<EvLine>(() => {
      const hit = this.events.find(pred);
      if (hit) return { value: hit };
      if (this.exit && this.closed) return { error: new Error(`worker exited without matching event:\n${tail()}`) };
      return null;
    }, timeoutMs, () => new Error(`timed out waiting for event:\n${tail()}`));
  }

  waitReady(timeoutMs?: number): Promise<void> {
    return this.waitEvent((e) => e.ev === 'READY', timeoutMs).then(() => undefined);
  }

  waitExit(timeoutMs = 60000): Promise<ExitInfo> {
    return this.until<ExitInfo>(
      () => (this.exit ? { value: this.exit } : null), timeoutMs,
      () => new Error(`timed out waiting for exit of pid ${this.pid}`));
  }

  async kill(): Promise<void> {
    if (this.exit) return;
    this.signal('SIGKILL');
    await this.waitExit();
  }

  private wake(): void {
    for (const w of [...this.waiters]) w();
  }

  private onStdout(text: string): void {
    this.output += text;
    const lines = (this.partial + text).split('\n');
    this.partial = lines.pop() ?? '';
    for (const line of lines) this.onLine(line.replace(/\r$/, ''));
    this.wake();
  }

  private onLine(line: string): void {
    if (!line.startsWith('EV ')) return;
    try {
      const parsed = JSON.parse(line.slice(3));
      if (parsed === null || typeof parsed !== 'object') return;
      if (typeof parsed.at !== 'number') parsed.at = Date.now();
      this.events.push(parsed as EvLine);
    } catch { /* ignore unparsable line */ }
  }

  private until<T>(probe: () => { value: T } | { error: Error } | null, timeoutMs: number, onTimeout: () => Error): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      const check = (): boolean => {
        const r = probe();
        if (!r) return false;
        if (timer) clearTimeout(timer);
        this.waiters.delete(check);
        if ('error' in r) reject(r.error); else resolve(r.value);
        return true;
      };
      if (check()) return;
      this.waiters.add(check);
      timer = setTimeout(() => { this.waiters.delete(check); reject(onTimeout()); }, timeoutMs);
    });
  }
}

const registry: WorkerProc[] = [];
const ENTRIES = {
  fixture: 'apps/worker/src/runtime/test/worker-child.ts',
  worker: 'apps/worker/src/index.ts',
  api: 'apps/api/src/index.ts',
};

export function spawnWorker(env: WorkerEnv, opts: SpawnOptions = {}): WorkerProc {
  const entry = path.join(REPO_ROOT, ENTRIES[opts.entry ?? 'fixture']);
  const app = opts.entry === 'api' ? 'api' : 'worker';
  const child = spawn(
    process.execPath,
    ['-r', '@swc-node/register', '-r', path.join(__dirname, 'src-resolve.cjs'), entry],
    {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: process.env.PATH ?? '',
      NODE_OPTIONS: '',
      SWC_NODE_PROJECT: path.join(REPO_ROOT, 'apps', app, 'tsconfig.json'),
      DATABASE_URL: env.db.appUrl,
      GATE_DIR: env.gateDir,
      // The real entry opens the file store at start-up; the roots must be writable here.
      STORAGE_UPLOAD_ROOT: path.join(env.gateDir, 'uploads'),
      STORAGE_RESULT_ROOT: path.join(env.gateDir, 'results'),
      // The thresholds of the accepted-translation check have no default; the real entry refuses to start without them.
      LENGTH_RATIO_MIN_INPUT_CHARS: '40',
      LENGTH_RATIO_FLOOR: '0.6',
      LENGTH_RATIO_CEILING: '1.6',
      LOW_CONFIDENCE_SHARE: '0.2',
      ...FAST,
      ...opts.env,
    },
    },
  );
  child.on('error', () => {});
  const proc = new WorkerProc(child);
  registry.push(proc);
  return proc;
}

export async function stopAllWorkers(): Promise<void> {
  const procs = registry.splice(0);
  await Promise.all(procs.map((p) => p.kill().catch(() => undefined)));
}

export function keepAlive(env: WorkerEnv, opts: SpawnOptions = {}): { procs: WorkerProc[]; stop(): Promise<void> } {
  const procs: WorkerProc[] = [];
  let stopped = false;
  const launch = (): void => {
    const proc = spawnWorker(env, opts);
    procs.push(proc);
    proc.waitExit(86_400_000).then(async () => {
      if (stopped || proc.signalledByTest !== null) return;
      await sleep(300);
      if (!stopped) launch();
    }).catch(() => undefined);
  };
  launch();
  return {
    procs,
    async stop() {
      stopped = true;
      await Promise.allSettled(procs.map((p) => p.kill()));
    },
  };
}

export async function seedUnitJob(
  env: WorkerEnv,
  opts: { state?: string; deadlineAt?: Date; units?: number } = {},
): Promise<{ jobId: string; documentId: string; unitIds: string[] }> {
  const jobId = await insertJobAt(env.admin, opts.state ?? 'running', opts.deadlineAt ? { deadline_at: opts.deadlineAt } : {});
  const documentId = await insertDocument(env.admin, jobId);
  const unitIds: string[] = [];
  for (let i = 0; i < (opts.units ?? 1); i++) unitIds.push(await insertUnit(env.admin, documentId, i));
  return { jobId, documentId, unitIds };
}

const bossStart = new WeakMap<object, Promise<unknown>>();

export async function enqueueItem(env: WorkerEnv, kind: string, data: Record<string, unknown>): Promise<string> {
  if (!env.boss) {
    const { PgBoss } = require('pg-boss');
    env.boss = new PgBoss({ connectionString: env.db.appUrl, migrate: false, supervise: false, schedule: false });
    env.boss.on('error', () => {});
    bossStart.set(env.boss, env.boss.start());
  }
  await bossStart.get(env.boss);
  const id = await env.boss.send(kind, data);
  if (!id) throw new Error(`failed to enqueue ${kind} item`);
  return id;
}

export async function enqueueUnit(
  env: WorkerEnv,
  seed: { jobId: string; unitIds: string[] },
  index: number,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const unitId = seed.unitIds[index];
  if (unitId === undefined) throw new Error(`no unit at index ${index}`);
  return enqueueItem(env, 'unit', { jobId: seed.jobId, unitId, stage: 'improve', ...extra });
}

async function rows(env: WorkerEnv, sql: string, params: unknown[]): Promise<any[]> {
  return (await env.admin.query(sql, params)).rows;
}

export async function itemRow(env: WorkerEnv, itemId: string): Promise<{
  id: string; name: string; state: string; retry_count: number; heartbeat_on: Date | null; completed_on: Date | null;
} | null> {
  const r = await rows(env, 'SELECT id, name, state, retry_count, heartbeat_on, completed_on FROM pgboss.job WHERE id = $1::uuid', [itemId]);
  return r[0] ?? null;
}

export async function unitRow(env: WorkerEnv, unitId: string): Promise<{
  state: string; failure_count: number; delivery_count: number; dead_reason: string | null;
}> {
  const r = await rows(env, 'SELECT state, failure_count, delivery_count, dead_reason FROM units WHERE id = $1::uuid', [unitId]);
  if (!r[0]) throw new Error(`unit ${unitId} not found`);
  return r[0];
}

export async function failureEvents(env: WorkerEnv, jobId: string): Promise<Array<{ seq: number; payload: any }>> {
  const r = await rows(env, "SELECT seq, payload FROM job_events WHERE job_id = $1::uuid AND kind = 'item_failure' ORDER BY seq", [jobId]);
  return r.map((x) => ({ seq: Number(x.seq), payload: x.payload }));
}

export async function jobStatusRow(env: WorkerEnv, jobId: string): Promise<{ state: string; error_code: string | null }> {
  const r = await rows(env, 'SELECT state, error_code FROM jobs WHERE id = $1::uuid', [jobId]);
  if (!r[0]) throw new Error(`job ${jobId} not found`);
  return r[0];
}

export async function turnRows(env: WorkerEnv, jobId: string): Promise<Array<{ turn_index: number; attempt: number; text: string }>> {
  return rows(env, 'SELECT turn_index, attempt, text FROM test_turns WHERE job_id = $1::uuid ORDER BY turn_index, unit_id', [jobId]);
}

export async function blockRows(env: WorkerEnv, documentId: string): Promise<Array<{ position: number; source_text: string }>> {
  return rows(env, 'SELECT position, source_text FROM blocks WHERE document_id = $1::uuid ORDER BY position', [documentId]);
}

export async function settledSuccesses(
  env: WorkerEnv,
  jobId: string,
  unitId: string,
): Promise<Array<{ turn_index: number; attempt: number }>> {
  return rows(
    env,
    "SELECT turn_index, attempt FROM ledger_events WHERE job_id = $1::uuid AND subject_id = $2::text AND event = 'settled' AND status = 'success' ORDER BY turn_index, attempt",
    [jobId, unitId],
  );
}

export async function ledgerCount(env: WorkerEnv, jobId: string): Promise<number> {
  const r = await rows(env, 'SELECT count(*)::int AS n FROM ledger_events WHERE job_id = $1::uuid', [jobId]);
  return Number(r[0]?.n ?? 0);
}

export async function snapshot(env: WorkerEnv, jobId: string, documentId: string, itemId: string): Promise<string> {
  const ledgerRows = await rows(env, 'SELECT * FROM ledger_events WHERE job_id = $1::uuid ORDER BY created_at, attempt, event', [jobId]);
  const ledger = ledgerRows.map((row) => { const copy = { ...row }; delete copy.id; return copy; });
  const item = await itemRow(env, itemId);
  const itemOut = item ? { id: item.id, name: item.name, state: item.state, retry_count: item.retry_count, completed_on: item.completed_on } : null;
  return JSON.stringify({ ledger, turns: await turnRows(env, jobId), blocks: await blockRows(env, documentId), item: itemOut });
}

export async function statusAfterRestart(env: WorkerEnv, jobId: string): Promise<any> {
  const client = createDbClient({ url: env.db.appUrl, poolSize: 2 });
  try {
    // The status query is scoped to the account that owns the job.
    const owner = await env.admin.query('SELECT account_id FROM jobs WHERE id = $1', [jobId]);
    return await getJobStatus(client, owner.rows[0].account_id, jobId);
  } finally {
    await client.$disconnect();
  }
}

export function openGate(env: WorkerEnv, name: string): void {
  fs.writeFileSync(path.join(env.gateDir, name), '');
}

export async function setupWorkerEnv(): Promise<WorkerEnv> {
  const db = await migratedDatabase();
  let app: any;
  let admin: Client | undefined;
  let gateDir: string | undefined;
  try {
    app = createDbClient({ url: db.appUrl, poolSize: 10 });
    admin = await connect(db.migratorUrl);
    gateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dt057-gates-'));
    await admin.query(
      'CREATE TABLE test_turns (job_id uuid NOT NULL, unit_id uuid NOT NULL, turn_index integer NOT NULL, ' +
        'attempt integer NOT NULL, text text NOT NULL, PRIMARY KEY (job_id, unit_id, turn_index))',
    );
    await admin.query('GRANT SELECT, INSERT, UPDATE, DELETE ON test_turns TO app');
    return { db, app, admin, gateDir, deadlines: loadDeadlines(FAST), boss: null };
  } catch (err) {
    const adminClient = admin;
    const dir = gateDir;
    if (dir) await ignoreErrors(() => fs.rmSync(dir, { recursive: true, force: true }));
    if (adminClient) await ignoreErrors(() => adminClient.end());
    if (app) await ignoreErrors(() => app.$disconnect());
    await ignoreErrors(() => db.drop());
    throw err;
  }
}

export async function teardownWorkerEnv(env: WorkerEnv | undefined): Promise<void> {
  if (!env) return;
  const e = env;
  const errors: unknown[] = [];
  const step = async (fn: () => unknown): Promise<void> => {
    try { await fn(); } catch (err) { errors.push(err); }
  };
  await step(() => stopAllWorkers());
  await step(() => e.boss?.stop({ graceful: false }));
  await step(() => e.app.$disconnect());
  await step(() => e.admin.end());
  await step(() => e.db.drop());
  await step(() => fs.rmSync(e.gateDir, { recursive: true, force: true }));
  if (errors.length > 0) throw errors[0];
}
