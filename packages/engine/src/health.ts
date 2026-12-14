import { EngineError } from './errors';
import { assertSignal } from './http';
import type { HealthStatus } from './types';

export const HEALTH_WINDOW_MS = 30_000;

export interface HealthProbeOptions {
  probe: (signal: AbortSignal) => Promise<HealthStatus>;
  now: () => number;
}

export function createHealthProbe(
  options: HealthProbeOptions,
): (signal: AbortSignal) => Promise<HealthStatus> {
  let cached: { status: HealthStatus; finishedAt: number } | undefined;
  let running: Promise<HealthStatus> | undefined;

  const start = (): Promise<HealthStatus> => {
    const controller = new AbortController();
    const current = (async () => options.probe(controller.signal))().then(
      (status) => {
        running = undefined;
        cached = { status, finishedAt: options.now() };
        return status;
      },
      (error: unknown) => {
        running = undefined;
        throw error;
      },
    );
    running = current;
    return current;
  };

  return async (signal: AbortSignal): Promise<HealthStatus> => {
    assertSignal(signal);
    if (!running && cached && options.now() - cached.finishedAt < HEALTH_WINDOW_MS) {
      return cached.status;
    }
    const shared = running ?? start();
    return new Promise<HealthStatus>((resolve, reject) => {
      const onAbort = (): void => {
        signal.removeEventListener('abort', onAbort);
        reject(new EngineError('aborted'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      void shared.then(
        (status) => {
          signal.removeEventListener('abort', onAbort);
          resolve(status);
        },
        (error: unknown) => {
          signal.removeEventListener('abort', onAbort);
          reject(error);
        },
      );
    });
  };
}
