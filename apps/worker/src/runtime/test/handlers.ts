import fs from 'node:fs';
import path from 'node:path';
import type { HandlerEntry, HeldAttempt } from '../../../../../packages/queue/src';
import { DB_POOL_SIZE } from '../../../../../packages/db/src';
import { runStaged } from './staged';

export interface HandlerContext {
  emit(ev: string, fields?: Record<string, unknown>): void;
  gateDir: string;
  getQueue(): any;
  db: any;
}

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export async function completeItem(ctx: HandlerContext, held: HeldAttempt): Promise<void> {
  await ctx.getQueue().fencedWrite(held, (f: any) => ctx.getQueue().complete(f, held), { rows: 1 });
}

export async function waitGate(
  ctx: HandlerContext,
  held: HeldAttempt,
  name: string,
  file: string,
): Promise<void> {
  ctx.emit('POINT', { itemId: held.itemId, retry: held.retryCount, name });
  const gate = path.join(ctx.gateDir, file);
  while (!fs.existsSync(gate)) await sleep(50);
}

export function buildHandlers(ctx: HandlerContext): HandlerEntry[] {
  const kinds = ['prepare', 'unit', 'finalize'] as const;
  return kinds.map((kind): HandlerEntry => ({
    id: kind,
    path: 'apps/worker/src/' + kind + '/handler.ts',
    module: {
      kind,
      deadline: (data: any) => (typeof data.deadlineS === 'number' ? data.deadlineS : 60),
      handle: (held, signal) => dispatch(ctx, held, signal),
    },
  }));
}

async function dispatch(ctx: HandlerContext, held: HeldAttempt, signal: AbortSignal): Promise<void> {
  const mode = typeof held.data.mode === 'string' ? held.data.mode : 'ok';
  if (mode === 'staged') return runStaged(ctx, held, signal);

  ctx.emit('HANDLE', { itemId: held.itemId, retry: held.retryCount, mode, unitId: held.data.unitId });
  const onAbort = () => ctx.emit('SIGNAL', { itemId: held.itemId, retry: held.retryCount });
  signal.addEventListener('abort', onAbort, { once: true });
  if (signal.aborted) onAbort();

  switch (mode) {
    case 'ok':
      await completeAndDone(ctx, held);
      return;
    case 'work':
      await work(ctx, held, signal);
      return;
    case 'hold':
      await hold(ctx, held, signal);
      return;
    case 'ignore':
      await new Promise<void>(() => undefined);
      return;
    case 'hold-throw':
      // Honours the signal the way fetch and most adapters do: by rejecting.
      while (!signal.aborted) await sleep(100);
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    case 'fail':
      throw new Error('boom');
    case 'die':
      await die(ctx, held);
      return;
    case 'script':
      await runScript(ctx, held, signal);
      return;
    default:
      throw new Error('unknown mode ' + mode);
  }
}

async function completeAndDone(ctx: HandlerContext, held: HeldAttempt): Promise<void> {
  await completeItem(ctx, held);
  ctx.emit('DONE', { itemId: held.itemId, retry: held.retryCount });
}

async function work(ctx: HandlerContext, held: HeldAttempt, signal: AbortSignal): Promise<void> {
  const ms = typeof held.data.ms === 'number' ? held.data.ms : 0;
  let elapsed = 0;
  while (elapsed < ms) {
    if (signal.aborted) return;
    const step = Math.min(50, ms - elapsed);
    await sleep(step);
    elapsed += step;
    if (signal.aborted) return;
  }
  await completeAndDone(ctx, held);
}

async function hold(ctx: HandlerContext, held: HeldAttempt, signal: AbortSignal): Promise<void> {
  const release = path.join(ctx.gateDir, `release.${held.data.unitId}`);
  while (true) {
    if (fs.existsSync(release)) {
      await completeAndDone(ctx, held);
      return;
    }
    if (signal.aborted) {
      if (held.data.writeAfterSignal === true && typeof held.data.documentId === 'string') {
        await lateWrite(ctx, held, held.data.documentId);
      }
      return;
    }
    await sleep(100);
  }
}

async function lateWrite(ctx: HandlerContext, held: HeldAttempt, documentId: string): Promise<void> {
  try {
    await ctx.getQueue().fencedWrite(held, async (f: any) => {
      await f.$executeRaw`INSERT INTO blocks (document_id, position, kind, source_text) VALUES (${documentId}::uuid, 99, 'paragraph', 'late')`;
    }, { rows: 1 });
    ctx.emit('WRITE_REFUSED', { itemId: held.itemId, code: 'none' });
  } catch (error) {
    const code = (error as { code?: unknown })?.code ?? String(error);
    ctx.emit('WRITE_REFUSED', { itemId: held.itemId, code });
  }
}

async function die(ctx: HandlerContext, held: HeldAttempt): Promise<void> {
  const until = typeof held.data.dieUntil === 'number' ? held.data.dieUntil : Infinity;
  if (held.retryCount < until) {
    process.kill(process.pid, 'SIGKILL');
    await new Promise<void>(() => undefined);
    return;
  }
  await completeAndDone(ctx, held);
}

async function runScript(
  ctx: HandlerContext,
  held: HeldAttempt,
  signal: AbortSignal,
): Promise<void> {
  const script = held.data.script;
  const step = Array.isArray(script) && typeof script[held.retryCount] === 'string'
    ? script[held.retryCount] as string
    : 'ok';
  switch (step) {
    case 'hold':
      await hold(ctx, held, signal);
      return;
    case 'die':
      await die(ctx, held);
      return;
    case 'fail':
      throw new Error('boom');
    case 'write-timeout':
      await writeTimeout(ctx, held);
      return;
    case 'connection-timeout':
      await connectionTimeout(ctx, held);
      return;
    case 'ok':
      await completeAndDone(ctx, held);
      return;
    default:
      throw new Error('unknown mode ' + step);
  }
}

async function writeTimeout(ctx: HandlerContext, held: HeldAttempt): Promise<void> {
  await ctx.getQueue().fencedWrite(held, async (f: any) => {
    await f.$queryRaw`SELECT pg_sleep(4)`;
  }, { rows: 0 });
}

async function connectionTimeout(ctx: HandlerContext, held: HeldAttempt): Promise<void> {
  const writes = Array.from({ length: DB_POOL_SIZE + 3 }, () => writeTimeout(ctx, held));
  const results = await Promise.allSettled(writes);
  const timeout = results.find((result) =>
    result.status === 'rejected' && (result.reason as any)?.code === 'connection_wait_timeout');
  if (timeout?.status === 'rejected') throw timeout.reason;
  throw new Error('no connection timeout');
}
