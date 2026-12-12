/** The worker's side of the engine supervisor's HTTP interface (services/pdf-engine/supervisor/supervisor.py). */

export interface RunStatus {
  state: 'running' | 'done' | 'failed';
  code: string | null;
  pages: number | null;
  pid: number | null;
  /** Of a done run: the source lines that still stand in the output, by paragraph. Absent or null when not measured. */
  kept_lines?: string[][] | null;
}

/** The supervisor does not know the run: it restarted, or the run was removed. The item is delivered again. */
export class RunLostError extends Error {
  constructor(token: string) {
    super(`the engine service does not know run ${token}`);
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

export function createPdfEngineClient(baseUrl: string): PdfEngineClient {
  const url = (path: string): string => baseUrl.replace(/\/$/, '') + path;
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
      const response = await fetch(url(`/runs?${query.toString()}`), {
        method: 'POST',
        body: run.bytes as Uint8Array<ArrayBuffer>,
        headers: { 'content-type': 'application/pdf' },
        signal,
      });
      if (response.status === 429) return 'busy';
      if (response.status !== 202) throw new Error(`the engine service refused the run: ${response.status}`);
      return 'started';
    },
    async status(token, signal) {
      const response = await fetch(url(`/runs/${token}`), { signal });
      if (response.status === 404) throw new RunLostError(token);
      if (!response.ok) throw new Error(`the engine service answered ${response.status}`);
      return (await response.json()) as RunStatus;
    },
    async output(token, signal) {
      const response = await fetch(url(`/runs/${token}/output`), { signal });
      if (response.status === 404) throw new RunLostError(token);
      if (!response.ok) throw new Error(`the engine service answered ${response.status} for the output`);
      return Buffer.from(await response.arrayBuffer());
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
