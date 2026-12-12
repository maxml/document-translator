import type { Deadlines } from '@document-translator/config';
import type { DbClient } from '@document-translator/db';
import type { HandlerEntry, HeldAttempt, Queue } from '@document-translator/queue';
import type { Claims } from '@document-translator/queue/liveness';
import { countDelivery, recordFailure } from './counts';
import type { Caps } from './counts';

export interface InFlight {
  held: HeldAttempt;
  controller: AbortController;
  ended: boolean;
  abortReason: 'deadline' | 'terminal' | 'shutdown' | null;
}

export interface ItemDeps {
  queue: Queue;
  claims: Claims;
  db: DbClient;
  deadlines: Deadlines;
  caps: Caps;
  inflight: Set<InFlight>;
  isStopping(): boolean;
  log(line: Record<string, unknown>): void;
  exit(code: number): void;
}

interface RunState {
  fired: boolean;
  recording: Promise<void> | null;
  failureCount: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TERMINAL_STATES = new Set(['succeeded', 'failed', 'cancelled']);
const RELEASE_ATTEMPTS = 3;
const RELEASE_RETRY_MS = 500;
const RECORD_WAIT_MS = 2000;

function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

function errorMessage(error: unknown): string {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message : String(error);
}

function errorNumber(error: unknown, key: string): number | undefined {
  const value = (error as Record<string, unknown> | null)?.[key];
  return typeof value === 'number' ? value : undefined;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

// Wait for a promise, but give up after ms milliseconds.
async function waitAtMost(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

// A wait that ends when the signal aborts, whatever the awaited promise does (a database lock that is never given).
// The abandoned promise is left to settle or hang on its own; its late outcome is ignored.
function endsWhenAborted<T>(signal: AbortSignal, promise: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(new Error('aborted'));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

async function jobIsTerminal(deps: ItemDeps, jobId: string): Promise<boolean> {
  const rows = await deps.db.$queryRaw<unknown[]>`SELECT state FROM jobs WHERE id = ${jobId}::uuid`;
  const row: unknown = Array.isArray(rows) ? rows[0] : undefined;
  if (typeof row !== 'object' || row === null) return false;
  const state = (row as { state?: unknown }).state;
  return typeof state === 'string' && TERMINAL_STATES.has(state);
}

// Complete the item without running the handler. A stale attempt is fine.
async function completeWithoutWork(deps: ItemDeps, held: HeldAttempt): Promise<void> {
  try {
    await deps.queue.fencedWrite(held, (tx) => deps.queue.complete(tx, held), { rows: 1 });
  } catch (error) {
    if (errorCode(error) !== 'stale_attempt') throw error;
  }
}

// What an operator needs to find a failing unit: the item, the job and unit it belongs to, and a code.
function itemFields(held: HeldAttempt): Record<string, unknown> {
  const data = held.data as Record<string, unknown> | null | undefined;
  return { itemId: held.itemId, kind: held.kind, jobId: data?.jobId ?? null, unitId: data?.unitId ?? null };
}

function logDead(deps: ItemDeps, held: HeldAttempt, reason: string): void {
  deps.log({ event: 'unit_dead', code: 'unit_dead', reason, ...itemFields(held) });
}

function logNotRecorded(deps: ItemDeps, held: HeldAttempt, error: unknown): void {
  deps.log({
    event: 'failure_not_recorded',
    itemId: held.itemId,
    kind: held.kind,
    message: errorMessage(error),
  });
}

export async function releaseItem(deps: ItemDeps, item: InFlight, delayS: number): Promise<void> {
  if (item.ended) return;
  for (let attempt = 1; attempt <= RELEASE_ATTEMPTS; attempt += 1) {
    try {
      await deps.queue.fencedWrite(
        item.held,
        (tx) => deps.claims.release(tx, item.held, delayS),
        { rows: 1 },
      );
      item.ended = true;
      return;
    } catch (error) {
      if (errorCode(error) === 'stale_attempt') {
        item.ended = true;
        return;
      }
      if (attempt < RELEASE_ATTEMPTS) await sleep(RELEASE_RETRY_MS);
    }
  }
}

async function handleError(
  deps: ItemDeps,
  item: InFlight,
  state: RunState,
  error: unknown,
): Promise<void> {
  const held = item.held;
  const backoff = (): number => state.failureCount * deps.deadlines.base.QUEUE_SUPERVISION_INTERVAL_S;
  const code = errorCode(error);
  if (code === 'stale_attempt') {
    deps.log({
      event: 'stale_attempt',
      itemId: held.itemId,
      kind: held.kind,
      heldRetryCount: errorNumber(error, 'heldRetryCount') ?? held.retryCount,
      currentRetryCount: errorNumber(error, 'currentRetryCount') ?? null,
    });
    return;
  }
  if (item.abortReason === 'terminal' || item.abortReason === 'shutdown' || item.ended) return;
  if (code === 'fenced_write_timeout' || code === 'connection_wait_timeout') {
    await releaseItem(deps, item, deps.deadlines.base.QUEUE_SUPERVISION_INTERVAL_S);
    return;
  }
  if (item.abortReason === 'deadline') {
    if (state.recording) await state.recording;
    if (!item.ended) await releaseItem(deps, item, backoff());
    return;
  }
  deps.log({ event: 'handler_failed', code: code ?? 'handler_failed', ...itemFields(held) });
  try {
    const outcome = await recordFailure(deps.queue, deps.claims, held, 'handler_failed', deps.caps);
    if (outcome.dead) {
      logDead(deps, held, 'handler_failed');
      item.ended = true;
    } else {
      await releaseItem(
        deps,
        item,
        outcome.count * deps.deadlines.base.QUEUE_SUPERVISION_INTERVAL_S,
      );
    }
  } catch (recordError) {
    if (errorCode(recordError) === 'stale_attempt') return;
    logNotRecorded(deps, held, recordError);
  }
}

export async function runItem(deps: ItemDeps, entry: HandlerEntry, held: HeldAttempt): Promise<void> {
  const item: InFlight = {
    held,
    controller: new AbortController(),
    ended: false,
    abortReason: null,
  };
  deps.inflight.add(item);
  const state: RunState = { fired: false, recording: null, failureCount: 0 };
  let finished = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  let beating = false;

  const beat = async (): Promise<void> => {
    if (beating) return;
    beating = true;
    try {
      try {
        await deps.claims.touch(held);
      } catch {
        // ignore heartbeat errors
      }
      const jobId = held.data['jobId'];
      if (finished || item.ended || !isUuid(jobId)) return;
      if (!(await jobIsTerminal(deps, jobId))) return;
      if (finished || item.ended) return;
      // Complete first so the handler's next write is refused, then abort.
      await completeWithoutWork(deps, held);
      item.ended = true;
      item.abortReason = 'terminal';
      item.controller.abort();
    } catch {
      // swallow
    } finally {
      beating = false;
    }
  };

  try {
    heartbeat = setInterval(() => {
      void beat();
    }, deps.deadlines.base.QUEUE_HEARTBEAT_INTERVAL_S * 1000);

    // Nothing is awaited before the deadline is armed: the deadline comes from the item's own data, and every wait
    // below (the database included) ends by it, or by the process exit the grace timer brings.
    const seconds =
      typeof entry.module.deadline === 'function'
        ? entry.module.deadline(held.data)
        : entry.module.deadline;
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
      throw new Error('invalid handler deadline for kind ' + held.kind);
    }

    deadlineTimer = setTimeout(() => {
      state.fired = true;
      item.abortReason = 'deadline';
      item.controller.abort();
      graceTimer = setTimeout(() => {
        void (async () => {
          await waitAtMost(state.recording ?? Promise.resolve(), RECORD_WAIT_MS);
          deps.exit(1);
        })();
      }, deps.deadlines.base.STOP_GRACE_PERIOD_S * 1000);
      deps.log({ event: 'handler_deadline_exceeded', code: 'handler_deadline_exceeded', ...itemFields(held) });
      state.recording = (async () => {
        try {
          const outcome = await recordFailure(
            deps.queue,
            deps.claims,
            held,
            'handler_deadline_exceeded',
            deps.caps,
          );
          state.failureCount = outcome.count;
          if (outcome.dead) {
            logDead(deps, held, 'handler_deadline_exceeded');
            item.ended = true;
          }
        } catch (recordError) {
          if (errorCode(recordError) === 'stale_attempt') return;
          logNotRecorded(deps, held, recordError);
        }
      })();
    }, seconds * 1000);

    if (deps.isStopping()) {
      await releaseItem(deps, item, 0);
      return;
    }

    const signal = item.controller.signal;
    const jobId = held.data['jobId'];
    if (isUuid(jobId) && (await endsWhenAborted(signal, jobIsTerminal(deps, jobId)))) {
      await completeWithoutWork(deps, held);
      item.ended = true;
      return;
    }

    const delivery = await endsWhenAborted(signal, countDelivery(deps.queue, deps.claims, held, deps.caps));
    if (delivery.dead) {
      logDead(deps, held, 'delivery_limit');
      item.ended = true;
      return;
    }

    await entry.module.handle(held, item.controller.signal);

    if (state.fired && state.recording) await state.recording;
    if (item.abortReason === 'deadline' && !item.ended) {
      await releaseItem(
        deps,
        item,
        state.failureCount * deps.deadlines.base.QUEUE_SUPERVISION_INTERVAL_S,
      );
    }
  } catch (error) {
    try {
      await handleError(deps, item, state, error);
    } catch {
      // the error path never throws
    }
  } finally {
    finished = true;
    // The one place every exit of the handler passes (return, rejection, throw): after a
    // shutdown abort, or while stopping, an item still held goes back at once, no failure counted.
    if (!item.ended && item.abortReason !== 'terminal' && (item.abortReason === 'shutdown' || deps.isStopping())) {
      try {
        await releaseItem(deps, item, 0);
      } catch {
        // the release path never throws
      }
    }
    if (heartbeat !== undefined) clearInterval(heartbeat);
    if (deadlineTimer !== undefined) clearTimeout(deadlineTimer);
    if (graceTimer !== undefined) clearTimeout(graceTimer);
    deps.inflight.delete(item);
  }
}
