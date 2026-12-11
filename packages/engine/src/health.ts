import { EngineError } from './errors';
import { assertSignal } from './http';
import type { HealthStatus } from './types';

export const HEALTH_WINDOW_MS = 30_000;

export interface HealthProbeOptions {
  probe: (signal: AbortSignal) => Promise<HealthStatus>;
  now: () => number;
}

interface Waiter {
  signal: AbortSignal;
  resolve: (status: HealthStatus) => void;
  reject: (reason: unknown) => void;
  onAbort: () => void;
}

interface RunningProbe {
  controller: AbortController;
  waiters: Set<Waiter>;
}

export function createHealthProbe(
  options: HealthProbeOptions,
): (signal: AbortSignal) => Promise<HealthStatus> {
  let cached: { status: HealthStatus; finishedAt: number } | undefined;
  let running: RunningProbe | undefined;

  const waitFor = (active: RunningProbe, signal: AbortSignal): Promise<HealthStatus> =>
    new Promise((resolve, reject) => {
      const waiter: Waiter = {
        signal,
        resolve,
        reject,
        onAbort: () => undefined,
      };

      waiter.onAbort = () => {
        signal.removeEventListener('abort', waiter.onAbort);
        active.waiters.delete(waiter);
        reject(new EngineError('aborted'));
        if (running === active && active.waiters.size === 0) {
          running = undefined;
          active.controller.abort();
        }
      };

      active.waiters.add(waiter);
      signal.addEventListener('abort', waiter.onAbort, { once: true });
      if (signal.aborted) {
        waiter.onAbort();
      }
    });

  const execute = async (active: RunningProbe): Promise<void> => {
    try {
      const status = await options.probe(active.controller.signal);
      if (running !== active) {
        return;
      }
      running = undefined;
      cached = { status, finishedAt: options.now() };
      for (const waiter of active.waiters) {
        waiter.signal.removeEventListener('abort', waiter.onAbort);
        waiter.resolve(status);
      }
      active.waiters.clear();
    } catch (error) {
      if (running !== active) {
        return;
      }
      running = undefined;
      for (const waiter of active.waiters) {
        waiter.signal.removeEventListener('abort', waiter.onAbort);
        waiter.reject(error);
      }
      active.waiters.clear();
    }
  };

  return async (signal: AbortSignal): Promise<HealthStatus> => {
    assertSignal(signal);
    if (running) {
      return waitFor(running, signal);
    }
    if (cached && options.now() - cached.finishedAt < HEALTH_WINDOW_MS) {
      return cached.status;
    }

    const active: RunningProbe = {
      controller: new AbortController(),
      waiters: new Set(),
    };
    running = active;
    const waiting = waitFor(active, signal);
    void execute(active);
    return waiting;
  };
}
