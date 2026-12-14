import { format } from 'node:util';

// Spec j-fix2 Step A item 4 (F5): the api error reporter never writes a raw error that
// contains a sensitive value to stderr. Every route the text can take to stderr is
// captured: console.error / console.warn (what the default reporter uses) and
// process.stderr.write (what a fixed reporter or the logger might use).

describe('error reporter: nothing sensitive reaches stderr', () => {
  const stderrText: string[] = [];

  beforeEach(() => {
    stderrText.length = 0;
    jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      stderrText.push(format(...args));
    });
    jest.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
      stderrText.push(format(...args));
    });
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

  it('masks a bearer header, a token property and a token in the message of the error itself', () => {
    const err = Object.assign(new Error('GET /cb?token=LEAK_F5_QUERY failed'), {
      config: { headers: { Authorization: 'Bearer LEAK_F5_HEADER' } },
      token: 'LEAK_F5_TOKEN',
    });
    const text = report(err, { phase: 'request' });
    for (const secret of ['LEAK_F5_QUERY', 'LEAK_F5_HEADER', 'LEAK_F5_TOKEN']) {
      expect(text).not.toContain(secret);
    }
  });

  it('masks a sensitive value carried by the error cause', () => {
    const err = new Error('outer', {
      cause: Object.assign(new Error('inner'), { password: 'LEAK_F5_CAUSE_PASSWORD' }),
    });
    expect(report(err)).not.toContain('LEAK_F5_CAUSE_PASSWORD');
  });

  it('masks a sensitive value passed in the report context', () => {
    const text = report(new Error('boom'), { phase: 'request', apiKey: 'LEAK_F5_CONTEXT_KEY' });
    expect(text).not.toContain('LEAK_F5_CONTEXT_KEY');
  });

  it('masks a non-Error thrown value that holds a secret', () => {
    const text = report({ authorization: 'Bearer LEAK_F5_THROWN', note: 'x' });
    expect(text).not.toContain('LEAK_F5_THROWN');
  });
});
