import { EngineError } from './errors';

export interface EngineClientOptions {
  baseUrl: string;
  timeoutMs: number;
  retries: number;
}

export interface RequestOptions {
  method: 'GET' | 'POST';
  path: string;
  /**
   * The time (`Date.now()`) after which the request is not sent any more, neither first nor again: the engine keeps
   * working on a request its client gave up, so one that is sent too late would still run when the next call comes.
   */
  startBy?: number;
  body?: unknown;
  headers?: Record<string, string>;
  retries?: number;
}

export interface EngineClient {
  request(options: RequestOptions, signal: AbortSignal): Promise<unknown>;
}

interface AttemptInit {
  method: string;
  headers: Record<string, string>;
  body?: string;
}

export function assertSignal(signal: unknown): asserts signal is AbortSignal {
  if (!(signal instanceof AbortSignal)) {
    throw new EngineError('engine_invalid_request', 'A valid AbortSignal is required');
  }
  if (signal.aborted) {
    throw new EngineError('aborted', 'The request was aborted');
  }
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function validateClientOptions(options: EngineClientOptions): void {
  if (typeof options.baseUrl !== 'string') {
    throw new Error('baseUrl must be a string');
  }
  let protocol: string;
  try {
    protocol = new URL(options.baseUrl).protocol;
  } catch {
    throw new Error('baseUrl must be a valid URL');
  }
  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new Error('baseUrl must use the http or https protocol');
  }
  if (!isCount(options.timeoutMs) || !isCount(options.retries)) {
    throw new Error('timeoutMs and retries must be non-negative integers');
  }
}

function checkRequest(request: RequestOptions, fallback: number): number {
  if (typeof request.path !== 'string' || !request.path.startsWith('/')) {
    throw new EngineError('engine_invalid_request', 'The request path must start with a slash');
  }
  const retries = request.retries ?? fallback;
  if (!isCount(retries)) {
    throw new EngineError('engine_invalid_request', 'retries must be a non-negative integer');
  }
  return retries;
}

function encodeBody(body: unknown): string {
  try {
    return JSON.stringify(body);
  } catch {
    throw new EngineError('engine_invalid_request', 'The request body is not serializable');
  }
}

function buildInit(request: RequestOptions): AttemptInit {
  const headers: Record<string, string> = {};
  const init: AttemptInit = { method: request.method, headers };
  if (request.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = encodeBody(request.body);
  }
  Object.assign(headers, request.headers);
  return init;
}

function statusError(status: number): EngineError | undefined {
  if (status === 200) {
    return undefined;
  }
  if (status === 429 || (status >= 500 && status <= 599)) {
    return new EngineError('engine_unavailable', `The engine answered with status ${status}`);
  }
  if (status === 400) {
    return new EngineError('engine_invalid_request', 'The engine rejected the request');
  }
  return new EngineError('engine_bad_output', `Unexpected engine status ${status}`);
}

function transportError(error: unknown, signal: AbortSignal, timeout: AbortSignal): EngineError {
  if (signal.aborted) {
    return new EngineError('aborted', 'The request was aborted');
  }
  if (error instanceof EngineError) {
    return error;
  }
  if (timeout.aborted) {
    return new EngineError('engine_timeout', 'The engine did not answer in time');
  }
  return new EngineError('engine_unavailable', 'The engine could not be reached');
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new EngineError('engine_bad_output', 'The engine answered with invalid JSON');
  }
}

async function runAttempt(
  url: string,
  init: AttemptInit,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = AbortSignal.any([signal, timeout]);
  let text: string;
  try {
    const response = await fetch(url, { ...init, redirect: 'manual', signal: combined });
    const failure = statusError(response.status);
    if (failure !== undefined) {
      throw failure;
    }
    text = await response.text();
  } catch (error) {
    throw transportError(error, signal, timeout);
  }
  if (signal.aborted) {
    throw new EngineError('aborted', 'The request was aborted');
  }
  return parseJson(text);
}

export function createEngineClient(options: EngineClientOptions): EngineClient {
  validateClientOptions(options);
  const base = options.baseUrl.replace(/\/+$/, '');
  const { timeoutMs, retries } = options;
  return {
    async request(request: RequestOptions, signal: AbortSignal): Promise<unknown> {
      assertSignal(signal);
      const maxRetries = checkRequest(request, retries);
      const init = buildInit(request);
      let lastError: EngineError | undefined;
      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        if (!signal.aborted && request.startBy !== undefined && Date.now() > request.startBy) {
          throw lastError ?? new EngineError('engine_timeout', 'The engine was too slow to be given the request');
        }
        if (signal.aborted) {
          throw new EngineError('aborted', 'The request was aborted');
        }
        try {
          return await runAttempt(base + request.path, init, signal, timeoutMs);
        } catch (error) {
          if (!(error instanceof EngineError) || error.code !== 'engine_unavailable') {
            throw error;
          }
          lastError = error;
        }
      }
      throw lastError ?? new EngineError('engine_unavailable', 'The engine could not be reached');
    },
  };
}
