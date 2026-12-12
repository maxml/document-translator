import { AuthError } from '@document-translator/auth';
import { describeError, knownErrorCodes } from '@document-translator/shared-types';
import { StorageError } from '@document-translator/storage';
import { EngineError } from '../../../../packages/engine/src/errors';
import { ProblemError } from './problem';
import { ProblemFilter } from './problem.filter';

function run(exception: unknown): { status: number; headers: Record<string, string>; body: any } {
  const out = { status: 0, headers: {} as Record<string, string>, body: undefined as any };
  const reply = {
    status(code: number) { out.status = code; return reply; },
    header(name: string, value: string) { out.headers[name.toLowerCase()] = value; return reply; },
    send(text: string) { out.body = JSON.parse(text); return reply; },
  };
  const host = { switchToHttp: () => ({ getResponse: () => reply, getRequest: () => ({ id: 'req-1' }) }) };
  new ProblemFilter().catch(exception, host as never);
  return out;
}

describe('every catalogue code renders a specific problem and none is generic', () => {
  const codes = knownErrorCodes();

  test('the catalogue is not empty and holds the codes of this API', () => {
    expect(codes.length).toBeGreaterThan(20);
    for (const code of ['translations_at_once_limit', 'unsupported_rendition', 'job_not_found', 'idempotency_key_required']) {
      expect(codes).toContain(code);
    }
  });

  test.each(codes)('%s renders type, title, status, code, a specific detail, message and next step', (code) => {
    const described = describeError(code)!;
    const cause = `cause of ${code} in this request`;
    const { status, headers, body } = run(new ProblemError(code, cause));
    expect(status).toBe(described.status);
    expect(headers['content-type']).toBe('application/problem+json');
    expect(body).toMatchObject({ code, status: described.status, title: described.message, message: described.message, next_step: described.next_step, detail: cause });
    expect(body.type).toContain(code);
    expect(JSON.stringify(body)).not.toMatch(/stack|\bat .*\(/);
  });

  test('no two codes share one message', () => {
    const messages = codes.map((code) => describeError(code)!.message);
    expect(new Set(messages).size).toBe(messages.length);
  });

  test('an unexpected exception renders internal_error with a correlation id and none of its internals', () => {
    const { status, body } = run(new Error('connection to 10.0.0.5:5432 refused\n    at Pool.connect (/srv/app/db.js:10:3)'));
    expect(status).toBe(500);
    expect(body.code).toBe('internal_error');
    expect(body.correlation_id).toBe('req-1');
    const text = JSON.stringify(body);
    expect(text).not.toContain('10.0.0.5');
    expect(text).not.toContain('/srv/app');
    expect(text).not.toContain('Pool.connect');
  });

  // The classification choke point: the exported error classes themselves, not a ProblemError built from their code.
  test.each([
    ['storage_full', 507, () => new StorageError('storage_full')],
    ['storage_write_failed', 500, () => new StorageError('storage_write_failed')],
    ['invalid_storage_key', 400, () => new StorageError('invalid_storage_key')],
    ['engine_unavailable', 503, () => new EngineError('engine_unavailable', 'connect ECONNREFUSED 10.1.2.3:5000')],
    ['engine_timeout', 504, () => new EngineError('engine_timeout')],
    ['engine_bad_output', 502, () => new EngineError('engine_bad_output')],
  ])('the real %s error renders its own code and catalogue status', (code, status, make) => {
    const out = run(make());
    expect([out.body.code, out.status]).toEqual([code, status]);
    expect(out.body.status).toBe(status);
    // the message of the error may name an address; the detail is the catalogue's
    expect(JSON.stringify(out.body)).not.toContain('10.1.2.3');
  });

  test('an error that only carries the name of a domain class stays internal_error with its code unknown', () => {
    const impostor = Object.assign(new Error('x'), { name: 'StorageError', code: 'not_a_catalogue_code' });
    const out = run(impostor);
    expect([out.status, out.body.code]).toEqual([500, 'internal_error']);
  });

  test('an auth error keeps its code and carries Retry-After', () => {
    const { status, headers, body } = run(new AuthError('rate_limited', { retryAfterSeconds: 30 }));
    expect(status).toBe(429);
    expect(headers['retry-after']).toBe('30');
    expect(body.code).toBe('rate_limited');
  });
});
