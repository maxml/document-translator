'use client';

import { useEffect, useState } from 'react';
import {
  ApiError,
  connectionLostText,
  getJob,
  isApiError,
  isTerminal,
  type JobStatus,
} from '@/layers/shared/api';

export interface JobPollingState {
  /** The last status the API gave; it stays on screen while the connection is lost. */
  status?: JobStatus;
  /** The API cannot be reached, or it answered with a server error; polling goes on and clears this by itself. */
  trouble?: ApiError;
  /** The API refused the request (not signed in, no such job): polling has stopped. */
  fatal?: ApiError;
}

const RETRY_CAP_MS = 10_000;
const RETRY_AFTER_CAP_MS = 300_000;

/**
 * The pause before the next ask after a failure: it grows with the failures up to a ceiling, and a server that says
 * when to come back (Retry-After) is never asked sooner than that, up to five minutes.
 */
export function retryDelayMs(failures: number, intervalMs: number, retryAfterSeconds?: number): number {
  const grown = Math.min(intervalMs * 2 ** failures, RETRY_CAP_MS);
  const asked = Math.max(0, retryAfterSeconds ?? 0) * 1000;
  return Math.min(Math.max(grown, asked), RETRY_AFTER_CAP_MS);
}
// A refusal that says "not now" rather than "no": the job is still there, so polling carries on.
const RETRYABLE: ReadonlySet<number> = new Set([408, 425, 429]);

/**
 * Follows a job by asking the API for its status until it is finished. The job is identified by its id alone, so
 * the same page after a reload (or in another tab) carries on from the API's record. A request that gets no
 * answer is retried with a growing pause and never ends the polling.
 */
export function useJobPolling(id: string, intervalMs = 1500): JobPollingState {
  const [state, setState] = useState<JobPollingState>({});

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    let failures = 0;
    setState({});

    async function tick(): Promise<void> {
      try {
        const status = await getJob(id, controller.signal);
        if (cancelled) return;
        failures = 0;
        setState({ status });
        if (!isTerminal(status.state)) timer = setTimeout(() => void tick(), intervalMs);
      } catch (error) {
        if (cancelled) return;
        if (isApiError(error) && error.kind === 'problem' && error.status < 500 && !RETRYABLE.has(error.status)) {
          setState((previous) => ({ status: previous.status, fatal: error }));
          return;
        }
        failures += 1;
        const trouble = isApiError(error)
          ? error
          : new ApiError({ kind: 'connection', status: 0, ...connectionLostText() });
        setState((previous) => ({ status: previous.status, trouble }));
        timer = setTimeout(() => void tick(), retryDelayMs(failures, intervalMs, trouble.retryAfterSeconds));
      }
    }

    void tick();
    return () => {
      cancelled = true;
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [id, intervalMs]);

  return state;
}
