/* eslint-disable @typescript-eslint/no-explicit-any */
import { createLogger, maskQueryParams, redactValue } from './index';

// Reviewer red tests (lane j, pre-code round). Each row is a carrier the frozen
// suite (redaction.test.ts) does not reach, read from the RAW text the sink got.
// The reason each row exists is written above it: the naive implementation it
// catches, i.e. the mutation the coder's code must survive.

const CENSOR = '[redacted]';

function capture(pinoOptions?: Record<string, unknown>) {
  const raw: string[] = [];
  const sink = {
    write(chunk: string): void {
      raw.push(chunk);
    },
  };
  const logger = createLogger(
    {
      level: 'trace',
      name: 'test-service',
      ...(pinoOptions ? { pino: pinoOptions as never } : {}),
    },
    sink,
  );
  return {
    logger,
    raw: () => raw.join(''),
    lines: () =>
      raw
        .join('')
        .split('\n')
        .filter((l) => l.length > 0)
        .map((l) => JSON.parse(l) as Record<string, any>),
  };
}

describe('review: query masking reaches every string form (spec section 3, JR1)', () => {
  // Catches: a masker that only looks after `?` (OAuth implicit-flow tokens sit in the fragment).
  it('masks name=value pairs after a fragment marker', () => {
    const out = maskQueryParams('https://app.test/cb#access_token=LEAK_FRAG&state=s1');
    expect(out).not.toContain('LEAK_FRAG');
    expect(out).toContain('state=s1');
  });

  // Catches: String.replace without the global flag, or a Map/URLSearchParams.get that sees one value.
  it('masks every occurrence of a repeated parameter', () => {
    const out = maskQueryParams('/x?token=LEAK_JR1&ok=1&token=LEAK_JR2');
    expect(out).not.toContain('LEAK_JR1');
    expect(out).not.toContain('LEAK_JR2');
    expect(out).toContain('ok=1');
  });

  // Catches: `const [k, v] = pair.split('=')` that masks only up to the first padding `=`.
  it('masks a base64 value that itself contains `=` padding', () => {
    const out = maskQueryParams('/x?token=QUJDLEAKPAD==&ok=1');
    expect(out).not.toContain('QUJDLEAKPAD');
    expect(out).toContain('ok=1');
  });

  // Catches: a masker anchored to the start of the string or to a URL-only regex (JR1: the
  // exception reaches free text wherever a name=value pair appears).
  it('masks a name=value pair on the second line of a multi-line string', () => {
    const out = maskQueryParams('request failed\nGET /cb?token=LEAK_ML2&ok=1 -> 500');
    expect(out).not.toContain('LEAK_ML2');
    expect(out).toContain('ok=1');
  });

  it('masks a name=value pair inside free text (JR1 bounded exception)', () => {
    const out = maskQueryParams('retrying upstream with password=LEAK_FREE now');
    expect(out).not.toContain('LEAK_FREE');
  });
});

describe('review: final-line scrub carriers the frozen suite does not reach', () => {
  // Catches: a scrub that walks the parsed object but skips the message key (msg is a value
  // under a non-sensitive key; spec section 4 runs maskQueryParams over EVERY value).
  it('masks a query in the log message itself', () => {
    const { logger, raw, lines } = capture();
    logger.info('callback hit /cb?token=LEAK_MSG&ok=1');
    expect(raw()).not.toContain('LEAK_MSG');
    // Superseded (J5): `msg === 'callback hit /cb?token=[redacted]&ok=1'` pinned the masked free
    // text as `msg`; an unregistered message is replaced whole.
    expect(lines()[0]?.msg).toBe('unregistered message');
  });

  // Catches: a scrub that masks only top-level strings or skips strings inside arrays.
  it('masks queries inside arrays of strings at depth', () => {
    const { logger, raw } = capture();
    logger.info({ redirects: { chain: ['/a?ok=1', '/b?refresh_token=LEAK_ARRQ'] } }, 'redirects');
    expect(raw()).not.toContain('LEAK_ARRQ');
  });

  // Catches: a masker anchored with `^`/`$` without the multiline flag, or one that only treats
  // a whole value that LOOKS like a URL (starts with `/` or `http`) as URL-shaped.
  it('masks a query on the second line of a multi-line field value', () => {
    const { logger, raw } = capture();
    logger.info({ note: 'upstream said:\nGET /cb?token=LEAK_MLF&ok=1' }, 'multi-line');
    expect(raw()).not.toContain('LEAK_MLF');
    // superseded (T3, specs/j-v2.md): `ok=1` kept in an unlisted `note` field pinned the
    // deny-list shape; an unlisted field is written as "[redacted]" whole.
    expect(raw()).not.toContain('ok=1');
    expect(JSON.parse(raw().trim()).note).toBe('[redacted]');
  });

  // Catches: a scrub that redacts by key on the parsed line but does not treat a Buffer under a
  // sensitive key as one value (pino serialises it as {type:'Buffer', data:[...bytes]}; a walker
  // that descends into `data` and keeps numbers leaks the secret as a byte array).
  it('redacts a Buffer under a sensitive key, neither as text nor as a byte array', () => {
    const secret = Buffer.from('LEAK_BUF');
    const { logger, raw, lines } = capture();
    logger.info(
      { password: secret, req: { headers: { authorization: Buffer.from('Bearer LEAK_BUF2') } } },
      'buffers',
    );
    expect(raw()).not.toContain('LEAK_BUF');
    expect(raw()).not.toContain(Array.from(secret).join(','));
    expect(lines()[0]?.password).toBe(CENSOR);
    expect(lines()[0]?.req.headers.authorization).toBe(CENSOR);
  });

  // Fail closed (spec section 4) when the CALLER's composed hook throws: the line must be
  // replaced, not written raw, and logging must not throw into the request handler.
  it('fails closed when a caller streamWrite hook throws', () => {
    const { logger, raw, lines } = capture({
      hooks: {
        streamWrite: () => {
          throw new Error('caller hook broke');
        },
      },
    });
    expect(() => logger.info({ token: 'LEAK_HOOK_THROW' }, 'hook throws')).not.toThrow();
    expect(raw()).not.toContain('LEAK_HOOK_THROW');
    const out = lines();
    expect(out).toHaveLength(1);
    expect(out[0]?.level).toBe('error');
    expect(out[0]?.service).toBe('test-service');
  });

  // Axios-shaped error: `err.config.data` is the request body as a JSON STRING. A scrub that
  // only walks objects leaves the password inside the string. Spec decision needed (section 1
  // puts free text out of scope; this is structured data serialised into a string by a library,
  // under the `err` carrier the spec names). Delete this row only on a coordinator ruling.
  it('scrubs a sensitive key inside a JSON-encoded string under err (axios config.data)', () => {
    const { logger, raw } = capture();
    const err = Object.assign(new Error('Request failed with status code 401'), {
      config: {
        url: '/login',
        data: JSON.stringify({ username: 'bob', password: 'LEAK_JSONSTR' }),
      },
    });
    logger.error({ err }, 'upstream login failed');
    expect(raw()).not.toContain('LEAK_JSONSTR');
  });
});

describe('review: redactValue on binary and large values', () => {
  it('replaces a Buffer under a sensitive key with the censor', () => {
    const out = redactValue({ token: Buffer.from('LEAK_RV_BUF') }) as Record<string, unknown>;
    expect(out.token).toBe(CENSOR);
  });

  // Catches: a deep walker that treats a Buffer/typed array as a plain object (one key per byte):
  // it corrupts the value and costs O(bytes) per log call (a 1 MB upload buffer becomes a
  // million-key object). Non-sensitive binary must come back intact.
  it('returns a non-sensitive Buffer intact, not as an index-keyed object', () => {
    const blob = Buffer.alloc(1024 * 1024, 7);
    const out = redactValue({ blob }) as Record<string, unknown>;
    expect(Buffer.isBuffer(out.blob)).toBe(true);
    expect((out.blob as Buffer).equals(blob)).toBe(true);
  });
});
