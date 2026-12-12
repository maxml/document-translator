import { readJobLedger } from '../../ledger/src';
import type { Env } from '../../ledger/test/ledger-helpers';
export { setupLedgerEnv, teardownLedgerEnv, newJob, ledgerRows, errCode, race } from '../../ledger/test/ledger-helpers';
export type { Env };

export const MODEL = 'test-model';
export const PRICES = {
  'test-model': { inputMicrosPerMillion: 2000000, outputMicrosPerMillion: 6000000 },
};
// Default call: 1000 input tokens * 2 + 500 output tokens * 6 micro-dollars.
export const ESTIMATE = 5000;
export const PROMPT_MARKER = 'PROMPT-MARKER-7f3a';

// Lazy loaders: the production code must only be required inside tests.
export function llm(): any {
  return require('../src');
}
export function testing(): any {
  return require('../testing');
}

export interface FenceDouble {
  fencedWrite: (held: any, fn: (tx: any) => Promise<any>, options: { rows: number }) => Promise<any>;
  calls: Array<{ held: any; rows: number }>;
}

export function makeFence(env: Env, opts: { failAt?: Record<number, Error> } = {}): FenceDouble {
  const calls: FenceDouble['calls'] = [];
  const fencedWrite = async (held: any, fn: (tx: any) => Promise<any>, options: { rows: number }) => {
    calls.push({ held, rows: options.rows });
    const failure = opts.failAt?.[calls.length];
    if (failure) throw failure;
    const { makeFencedTx } = require('../../queue/testing');
    return env.app.$transaction((tx: any) => fn(makeFencedTx(tx)), {
      isolationLevel: 'ReadCommitted',
      timeout: 30000,
      maxWait: 30000,
    });
  };
  return { fencedWrite, calls };
}

export function heldFor(jobId: string, retryCount = 0): any {
  return { itemId: '00000000-0000-4000-8000-000000000001', kind: 'improve', retryCount, data: { jobId } };
}

export type GatewayOverrides = Record<string, unknown>;

export function makeGateway(fence: FenceDouble, provider: any, overrides: GatewayOverrides = {}): any {
  return llm().createGateway({
    provider,
    fencedWrite: fence.fencedWrite,
    model: MODEL,
    prices: PRICES,
    capMicros: 1000000,
    timeoutMs: 2000,
    retries: 0,
    backoffMs: 0,
    ...overrides,
  });
}

export function callInput(jobId: string, overrides: Record<string, unknown> = {}): any {
  return {
    held: heldFor(jobId),
    jobId,
    subjectId: 'block-1',
    stage: 'improve',
    prompt: 'Improve this text. ' + PROMPT_MARKER,
    estimatedInputTokens: 1000,
    maxOutputTokens: 500,
    ...overrides,
  };
}

// Fake-provider step; cost at PRICES: 120 * 2 + 30 * 6 = 420 micro-dollars.
export function success(
  inputTokens = 120,
  outputTokens = 30,
  text = 'improved text',
): { kind: 'success'; text: string; usage: { inputTokens: number; outputTokens: number } } {
  return { kind: 'success', text, usage: { inputTokens, outputTokens } };
}

export function totals(env: Env, jobId: string): Promise<any> {
  return readJobLedger(env.app, jobId);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function captureOutput<T>(fn: () => Promise<T>): Promise<{ value: T; output: string }> {
  const buffer: string[] = [];
  const render = (a: unknown): string => {
    if (typeof a === 'string') return a;
    if (a instanceof Uint8Array) return Buffer.from(a).toString();
    try {
      return JSON.stringify(a) ?? String(a);
    } catch {
      return String(a);
    }
  };
  const sink = (...args: unknown[]): boolean => {
    buffer.push(args.map(render).join(' '));
    return true;
  };
  const levels = ['log', 'info', 'warn', 'error', 'debug'];
  const con: any = console;
  const savedCon = levels.map((l) => con[l]);
  const savedOut = process.stdout.write;
  const savedErr = process.stderr.write;
  try {
    (process.stdout as any).write = sink;
    (process.stderr as any).write = sink;
    for (const l of levels) con[l] = sink;
    const value = await fn();
    return { value, output: buffer.join('\n') };
  } finally {
    process.stdout.write = savedOut;
    process.stderr.write = savedErr;
    levels.forEach((l, i) => {
      con[l] = savedCon[i];
    });
  }
}

export async function openTransactions(env: Env): Promise<number> {
  const res = await env.admin.query(
    `SELECT count(*)::int AS n FROM pg_stat_activity
     WHERE datname = current_database() AND pid <> pg_backend_pid()
       AND state LIKE 'idle in transaction%'`,
  );
  return res.rows[0].n;
}
