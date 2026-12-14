import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { allErrorTextCodes, describeError, errorText } from '@document-translator/shared-types';
import { server } from '@/test/msw/server';
import { API, authProblem, problem } from '@/test/msw/handlers';
import { ApiError, downloadOutput, failureText, getJob, isConnectionLost, signIn, statusView, type JobStatus } from './translator';

async function failureOf(run: () => Promise<unknown>): Promise<ApiError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('the call did not fail');
}

describe('every code of the error catalogue has its own message', () => {
  const codes = allErrorTextCodes();

  it('walks the whole catalogue, not a list kept in this file', () => {
    expect(codes.length).toBeGreaterThanOrEqual(77);
  });

  it('a problem answer of each code shows that code\'s message and next step, and no two codes share both', async () => {
    const seen = new Map<string, string>();
    for (const code of codes) {
      const status = describeError(code)?.status ?? 500;
      server.use(http.get(`${API}/jobs/j1`, () => problem(code, status < 400 ? 400 : status)));
      const failure = await failureOf(() => getJob('j1'));
      const expected = errorText(code);
      expect(failure.code).toBe(code);
      expect(failure.message).toBe(expected?.message);
      expect(failure.nextStep).toBe(expected?.next_step);
      expect(seen.get(`${failure.message}|${failure.nextStep}`), `${code} shares its text with ${seen.get(`${failure.message}|${failure.nextStep}`)}`).toBeUndefined();
      seen.set(`${failure.message}|${failure.nextStep}`, code);
    }
  });

  it('the failure text of a job that failed with each code is the same text', () => {
    for (const code of codes) {
      expect(failureText(code)).toEqual({ code, message: errorText(code)?.message, nextStep: errorText(code)?.next_step });
    }
  });

  it('a code the catalogue does not hold keeps its code and the server message, never a generic one', async () => {
    server.use(http.get(`${API}/jobs/j1`, () => HttpResponse.json({ code: 'brand_new_code', message: 'Brand new.' }, { status: 422 })));
    const failure = await failureOf(() => getJob('j1'));
    expect(failure.code).toBe('brand_new_code');
    expect(failure.message).toBe('Brand new.');
    expect(failure.message).not.toMatch(/something went wrong/i);
  });

  it('an answer that is not JSON at all keeps its status as the code and, for a status the catalogue covers, its text', async () => {
    server.use(http.get(`${API}/jobs/j1`, () => new HttpResponse('<html>Bad gateway</html>', { status: 502 })));
    const failure = await failureOf(() => getJob('j1'));
    expect(failure.code).toBe('http_502');
    expect(failure.message).toBe(errorText('intake_unavailable')?.message);
    expect(failure.nextStep).toBe(errorText('intake_unavailable')?.next_step);
  });

  it.each([
    [401, 'unauthenticated'],
    [413, 'upload_too_large'],
    [429, 'rate_limited'],
    [500, 'internal_error'],
    [503, 'intake_unavailable'],
    [504, 'intake_unavailable'],
  ])('a bare %i from a proxy in front of the API reads as %s, not as a generic failure', async (status, code) => {
    server.use(http.get(`${API}/jobs/j1`, () => new HttpResponse('Payload Too Large', { status })));
    const failure = await failureOf(() => getJob('j1'));
    expect(failure.code).toBe(`http_${status}`);
    expect(failure.message).toBe(errorText(code)?.message);
    expect(failure.nextStep).toBe(errorText(code)?.next_step);
  });

  it('a status the catalogue has no text for is named with its number', async () => {
    server.use(http.get(`${API}/jobs/j1`, () => new HttpResponse('teapot', { status: 418 })));
    const failure = await failureOf(() => getJob('j1'));
    expect(failure.code).toBe('http_418');
    expect(failure.message).toContain('418');
  });
});

describe('what a status says on a screen', () => {
  const status = (over: Partial<JobStatus>): JobStatus => ({
    id: 'j',
    state: 'succeeded',
    percent: 100,
    units: { done: 3, dead: 0, total: 3 },
    source_language: 'en',
    source_language_origin: 'user',
    error_code: null,
    improved_blocks: 0,
    low_confidence: false,
    low_confidence_count: 0,
    kept_strings: null,
    flagged_not_sent: null,
    ...over,
  });

  it.each([
    [false, 1],
    [false, 2],
    [true, 2],
    [true, 9],
  ])('a finished job with low_confidence=%s and %i blocks kept names the count and the source language, in the label and the notice', (low, count) => {
    // Some parts were translated: the total is larger than the kept count, or the job would be "nothing translated".
    const view = statusView(status({ low_confidence: low, low_confidence_count: count, units: { done: count + 3, dead: 0, total: count + 3 } }));
    expect(view.kept).toBe(count);
    expect(view.keptNotice).toContain(String(count));
    expect(view.keptNotice).toMatch(/stays? in the source language/);
    expect(view.label).toContain(String(count));
    expect(view.label).toMatch(/source language/);
  });

  it.each([false, true])('when every part stayed in the source language (low_confidence=%s) the view says nothing was translated', (low) => {
    const view = statusView(status({ low_confidence: low, low_confidence_count: 6, units: { done: 6, dead: 0, total: 6 } }));
    expect(view.nothingTranslated).toBe(true);
    expect(view.label).toBe('Nothing was translated');
    expect(view.keptNotice).toMatch(/nothing was translated/i);
  });

  it('a count below the total is not "nothing translated"', () => {
    const view = statusView(status({ low_confidence_count: 5, units: { done: 6, dead: 0, total: 6 } }));
    expect(view.nothingTranslated).toBe(false);
    expect(view.label).not.toBe('Nothing was translated');
  });

  it('a job with nothing kept says nothing of the kind, whatever low_confidence is', () => {
    for (const low of [false, true]) {
      const view = statusView(status({ low_confidence: low, low_confidence_count: 0 }));
      expect(view).toEqual({ label: 'Translation ready', kept: 0, keptNotice: null, nothingTranslated: false });
    }
  });

  it('a count that is not a positive number counts as none', () => {
    for (const count of [Number.NaN, -3, Number.POSITIVE_INFINITY]) {
      expect(statusView(status({ low_confidence_count: count })).kept).toBe(0);
    }
  });
});

describe('the failure model', () => {
  it('the auth routes\' { code, message } body is read like a problem, with the catalogue next step', async () => {
    server.use(http.post(`${API}/auth/session`, () => authProblem('invalid_credentials', 401)));
    const failure = await failureOf(() => signIn({ email: 'a@b.c', password: 'x' }));
    expect(failure.code).toBe('invalid_credentials');
    expect(failure.nextStep).toBe(errorText('invalid_credentials')?.next_step);
  });

  it('Retry-After is kept', async () => {
    server.use(http.post(`${API}/auth/session`, () => authProblem('rate_limited', 429, { 'retry-after': '30' })));
    const failure = await failureOf(() => signIn({ email: 'a@b.c', password: 'x' }));
    expect(failure.retryAfterSeconds).toBe(30);
  });

  it('a request that gets no answer is a lost connection, not a problem', async () => {
    server.use(http.get(`${API}/jobs/j1`, () => HttpResponse.error()));
    const failure = await failureOf(() => getJob('j1'));
    expect(failure.kind).toBe('connection');
    expect(isConnectionLost(failure)).toBe(true);
    expect(failure.message).toMatch(/connection/i);
  });

  it('sends the session cookie along and no token of its own', async () => {
    let authorization: string | null = 'unset';
    server.use(
      http.get(`${API}/jobs/j1`, ({ request }) => {
        authorization = request.headers.get('authorization');
        return HttpResponse.json({ id: 'j1' });
      }),
    );
    const spy = vi.spyOn(globalThis, 'fetch');
    try {
      await getJob('j1');
      const init = spy.mock.calls.find(([url]) => String(url).endsWith('/jobs/j1'))?.[1];
      expect(init?.credentials).toBe('include');
    } finally {
      spy.mockRestore();
    }
    expect(authorization).toBeNull();
  });

  it('names a download from the type when the file name header is not readable across origins', async () => {
    server.use(http.get(`${API}/jobs/abcdef123456/output`, () => new HttpResponse('# Hello', { headers: { 'content-type': 'text/markdown; charset=utf-8' } })));
    const file = await downloadOutput('abcdef123456');
    expect(file.filename).toBe('translation-abcdef12.md');
    server.use(http.get(`${API}/jobs/abcdef123456/output`, () => new HttpResponse('%PDF', { headers: { 'content-type': 'application/pdf' } })));
    expect((await downloadOutput('abcdef123456')).filename).toBe('translation-abcdef12.pdf');
  });

  it('prefers the name the API gives', async () => {
    server.use(
      http.get(`${API}/jobs/j1/output`, () =>
        new HttpResponse('x', { headers: { 'content-type': 'text/markdown', 'content-disposition': `attachment; filename="doc_uk.md"; filename*=UTF-8''%D0%B4%D0%BE%D0%BA_uk.md` } }),
      ),
    );
    expect((await downloadOutput('j1')).filename).toBe('док_uk.md');
  });
});
