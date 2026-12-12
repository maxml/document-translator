import { EngineOutageError } from '../runtime/outage';

/** The worker's side of the engine supervisor's HTTP interface (services/pdf-engine/supervisor/supervisor.py). */

export interface RunStatus {
  state: 'running' | 'done' | 'failed';
  code: string | null;
  pages: number | null;
  pid: number | null;
  /** Of a done run: the source lines that still stand in the output, by paragraph. Absent or null when not measured. */
  kept_lines?: string[][] | null;
}

/**
 * The supervisor does not know the run: it restarted, or the run was removed. That is an outage of the engine service,
 * not a fault of the document, so the item is delivered again and no failure is counted.
 */
export class RunLostError extends EngineOutageError {
  constructor(token: string) {
    super('pdf_engine_unavailable', `the engine service does not know run ${token}`);
    this.name = 'RunLostError';
  }
}

export interface StartRun {
  token: string;
  jobId: string;
  source: string;
  target: string;
  bytes: Uint8Array;
  startupS: number;
  perPageS: number;
  maxPages: number;
}

export interface PdfEngineClient {
  /** Starts a run; resolves 'busy' when every slot of the service is taken. */
  start(run: StartRun, signal: AbortSignal): Promise<'started' | 'busy'>;
  status(token: string, signal: AbortSignal): Promise<RunStatus>;
  output(token: string, signal: AbortSignal): Promise<Buffer>;
  /** Ends the child of the run by its token and removes its files. Never throws: a run already gone is fine. */
  end(token: string): Promise<void>;
}

/** The longest one request may take, its answer included: every request is short, only the run behind it is long. */
const CALL_LIMIT_MS = 60_000;

const AWAY_STATUSES = new Set([502, 503, 504]);

export function createPdfEngineClient(baseUrl: string, options: { callLimitMs?: number } = {}): PdfEngineClient {
  const callLimitMs = options.callLimitMs ?? CALL_LIMIT_MS;
  const url = (path: string): string => baseUrl.replace(/\/$/, '') + path;
  // The one place a request leaves from: a service that cannot be reached, drops the connection or does not answer in
  // time is an outage of the PDF engine, and nothing waits for it longer than the limit.
  const call = async (path: string, init: RequestInit, signal: AbortSignal): Promise<{ status: number; body: Buffer }> => {
    let status: number;
    let body: Buffer;
    try {
      const response = await fetch(url(path), { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(callLimitMs)]) });
      status = response.status;
      body = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (signal.aborted) throw error;
      throw new EngineOutageError('pdf_engine_unavailable', 'the PDF engine service could not be reached or did not answer in time', { cause: error });
    }
    if (AWAY_STATUSES.has(status)) throw new EngineOutageError('pdf_engine_unavailable', `the PDF engine service answered ${status}`);
    return { status, body };
  };
  return {
    async start(run, signal) {
      const query = new URLSearchParams({
        token: run.token,
        job: run.jobId,
        source: run.source,
        target: run.target,
        startup: String(run.startupS),
        per_page: String(run.perPageS),
        max_pages: String(run.maxPages),
      });
      const { status } = await call(`/runs?${query.toString()}`, {
        method: 'POST',
        body: run.bytes as Uint8Array<ArrayBuffer>,
        headers: { 'content-type': 'application/pdf' },
      }, signal);
      if (status === 429) return 'busy';
      if (status !== 202) throw new Error(`the engine service refused the run: ${status}`);
      return 'started';
    },
    async status(token, signal) {
      const { status, body } = await call(`/runs/${token}`, {}, signal);
      if (status === 404) throw new RunLostError(token);
      if (status !== 200) throw new Error(`the engine service answered ${status}`);
      return JSON.parse(body.toString('utf8')) as RunStatus;
    },
    async output(token, signal) {
      const { status, body } = await call(`/runs/${token}/output`, {}, signal);
      if (status === 404) throw new RunLostError(token);
      if (status !== 200) throw new Error(`the engine service answered ${status} for the output`);
      return body;
    },
    async end(token) {
      try {
        await fetch(url(`/runs/${token}`), { method: 'DELETE', signal: AbortSignal.timeout(10_000) });
      } catch {
        // The service is down or slow: its children die with it, and its deadline ends them otherwise.
      }
    },
  };
}
