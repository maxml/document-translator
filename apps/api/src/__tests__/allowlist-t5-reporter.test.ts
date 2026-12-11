import { inspect } from 'node:util';

// Restart v2 (specs/j-v2.md), rules T5 and T3 on the api error reporter, the other log write
// path of the api (console.error, `[error-reporter]`). Errors are written as
// {name, code, stack frames}; `message` only for allow-listed error classes (AppError
// subclasses with fixed messages); `cause` and `AggregateError.errors` recursively; the report
// context is a log record, so its fields follow the T3 registry (an unlisted key is
// "[redacted]").
//
// Reads what reached stderr by every route (console.error/warn, process.stderr.write), and
// decides on the absence of the original message text, never on wording.

describe('error reporter: T5/T3 allow-list on what reaches stderr', () => {
  const stderrText: string[] = [];

  beforeEach(() => {
    stderrText.length = 0;
    const sink = (...args: unknown[]) => void stderrText.push(inspect(args, { depth: null }));
    jest.spyOn(console, 'error').mockImplementation(sink);
    jest.spyOn(console, 'warn').mockImplementation(sink);
    jest.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => {
      stderrText.push(String(chunk));
      return true;
    }) as never);
  });
  afterEach(() => jest.restoreAllMocks());

  function report(err: unknown, context?: Record<string, unknown>): string {
    const { reportError } = jest.requireActual('../error-reporter');
    reportError(err, context);
    return stderrText.join('\n');
  }

  it('the sink is non-empty and names the error class', () => {
    const text = report(new RangeError('x'));
    expect(text).toContain('RangeError');
  });

  it('does not write the message of a plain error, even a non-sensitive-looking one', () => {
    const text = report(new Error('upstream db.internal.example refused user svc_plain'));
    expect(text).not.toContain('db.internal.example');
    expect(text).not.toContain('svc_plain');
  });

  it('does not write own properties of the error (request config, headers, data)', () => {
    const err = Object.assign(new Error('m'), {
      code: 'E_UP',
      config: { url: 'https://h.example/p', headers: { 'x-trace': 'trace-plain-header' } },
      response: { data: 'response-plain-body' },
    });
    const text = report(err);
    expect(text).toContain('E_UP');
    for (const t of ['h.example', 'trace-plain-header', 'response-plain-body']) {
      expect(text).not.toContain(t);
    }
  });

  it('applies the rule to the cause chain and to AggregateError.errors', () => {
    const text = report(
      new Error('outer-plain-msg', {
        cause: new AggregateError(
          [new TypeError('agg-a-plain'), new RangeError('agg-b-plain')],
          'agg-top-plain',
        ),
      }),
    );
    for (const t of ['outer-plain-msg', 'agg-a-plain', 'agg-b-plain', 'agg-top-plain']) {
      expect(text).not.toContain(t);
    }
    expect(text).toContain('AggregateError');
    expect(text).toContain('TypeError');
    expect(text).toContain('RangeError');
  });

  it('keeps the name chain of a cause that carries a secret property, without the secret or message', () => {
    // migrated from error-reporter-review-r2.test.ts (superseded: it pinned the cause MESSAGE)
    const err = new Error('outer failure', {
      cause: Object.assign(new RangeError('INNER_ROOT_CAUSE connection refused'), {
        password: 'LEAK_JR2_CAUSE',
      }),
    });
    const text = report(err);
    expect(text).not.toContain('LEAK_JR2_CAUSE');
    expect(text).not.toContain('INNER_ROOT_CAUSE');
    expect(text).not.toContain('outer failure');
    expect(text).toContain('RangeError');
  });

  it('does not write the message of an error that only claims the name AppError', () => {
    class AppError extends Error {
      constructor(message: string) {
        super(message);
        this.name = 'AppError';
      }
    }
    expect(report(new AppError('claimed-fixed-message'))).not.toContain('claimed-fixed-message');
  });

  it('writes an unlisted context field as [redacted] and never its value', () => {
    const text = report(new Error('m'), { note: 'context-plain-note', phase: 'request' });
    expect(text).not.toContain('context-plain-note');
    expect(text).toContain('note');
  });

  it('does not write a thrown non-Error value', () => {
    expect(report('thrown plain failure text')).not.toContain('thrown plain failure text');
    expect(report({ detail: 'thrown-object-plain' })).not.toContain('thrown-object-plain');
  });

  it('keeps the previous guarantee: a secret in the message, a token property and a bearer header never reach stderr', () => {
    const err = Object.assign(new Error('GET /cb?token=LEAK_T5_QUERY failed'), {
      config: { headers: { Authorization: 'Bearer LEAK_T5_HEADER' } },
      token: 'LEAK_T5_TOKEN',
    });
    const text = report(err, { phase: 'request' });
    for (const s of ['LEAK_T5_QUERY', 'LEAK_T5_HEADER', 'LEAK_T5_TOKEN']) {
      expect(text).not.toContain(s);
    }
  });
});
