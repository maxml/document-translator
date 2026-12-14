import { http, HttpResponse } from 'msw';
import { errorText } from '@document-translator/shared-types';

// Shared MSW request handlers for the web test suite (ADR-0005 §8). The default handlers describe a
// visitor who is not signed in; a test installs what its flow needs with `server.use(...)`.
export const API = 'http://localhost:4000';

/** A refusal exactly as the API writes it: application/problem+json with the catalogue's message and next step. */
export function problem(code: string, status: number, init: { headers?: Record<string, string>; detail?: string } = {}) {
  const text = errorText(code);
  return HttpResponse.json(
    {
      type: `urn:document-translator:problem:${code}`,
      title: text?.message ?? code,
      status,
      code,
      detail: init.detail ?? `The request was refused with ${code}.`,
      message: text?.message ?? code,
      next_step: text?.next_step ?? '',
      correlation_id: 'corr-1',
    },
    { status, headers: { ...init.headers, 'content-type': 'application/problem+json' } },
  );
}

/** A refusal of the auth routes, which answer with `{ code, message }` only. */
export function authProblem(code: string, status: number, headers: Record<string, string> = {}) {
  return HttpResponse.json({ code, message: errorText(code)?.message ?? code }, { status, headers });
}

export interface JobFixture {
  id: string;
  state: string;
  percent?: number | null;
  units?: { done: number; dead: number; total: number };
  source_language?: string | null;
  source_language_origin?: 'user' | 'detected' | null;
  error_code?: string | null;
  improved_blocks?: number;
  low_confidence?: boolean;
  low_confidence_count?: number;
  kept_strings?: { items: Array<{ text: string; truncated: boolean }>; omitted: number } | null;
  flagged_not_sent?: { count: number; reasons: Record<string, number> } | null;
}

export function jobStatus(fixture: JobFixture) {
  return {
    id: fixture.id,
    state: fixture.state,
    percent: fixture.percent ?? null,
    units: fixture.units ?? { done: 0, dead: 0, total: 0 },
    source_language: fixture.source_language ?? null,
    source_language_origin: fixture.source_language_origin ?? null,
    error_code: fixture.error_code ?? null,
    improved_blocks: fixture.improved_blocks ?? 0,
    low_confidence: fixture.low_confidence ?? false,
    low_confidence_count: fixture.low_confidence_count ?? 0,
    kept_strings: fixture.kept_strings ?? null,
    flagged_not_sent: fixture.flagged_not_sent ?? null,
    last_event: null,
    links: { self: `/jobs/${fixture.id}`, output: `/jobs/${fixture.id}/output`, improvements: `/jobs/${fixture.id}/improvements` },
  };
}

export const handlers = [
  http.get(`${API}/auth/me`, () => authProblem('unauthenticated', 401)),
  // The browser asks the web server for the API address; answered here so no test reaches a running stack.
  http.get('*/config', () => HttpResponse.json({ apiUrl: API })),
];
