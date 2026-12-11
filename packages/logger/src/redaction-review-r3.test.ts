import { createLogger, redactValue } from './index';

// Reviewer tests, lane j re-review round 3 (head 9517d1f). Choke point: the shared string
// scrub `redactValue`, which the logger's final-line scrub, the span attribute scrub and the
// api error reporter all call. Every row is a secret that survives it on HEAD (RED), except
// the rows marked "kept", which pin that the text around a masked value is not lost.

const scrubbed = (text: string): string => String(redactValue(text));
const secretOf = (text: string): string => /LEAK_JR3_\w+/.exec(text)?.[0] ?? 'NO_SECRET_IN_ROW';

function capture() {
  const raw: string[] = [];
  const logger = createLogger({ level: 'trace', name: 'test-service' }, {
    write: (chunk: string) => void raw.push(chunk),
  } as never);
  return { logger, raw: () => raw.join('') };
}

describe('review r3 JR3-1: free-text value ends at a shape the ruling does not list (RED)', () => {
  // specs/j-fix3.md: a sensitive value ends at whitespace, &, ;, a quote, <, >, end of line.
  // `#` is not on the list, yet VALUE_WORD (redaction.ts:86) stops there. A JSON or
  // util.inspect object written after `name=` stops at its first quote / space.
  it.each([
    ['# inside a password', 'job boom password=ab#LEAK_JR3_HASH retry'],
    ['# inside a colon value', 'password: ab#LEAK_JR3_HASHC'],
    ['JSON object after token=', 'token={"a":"LEAK_JR3_EQJSON"} next'],
    ['inspect object after token=', "token={ value: 'LEAK_JR3_EQOBJ' } next"],
  ])('masks the whole value: %s', (_name, text) => {
    expect(scrubbed(text)).not.toContain(secretOf(text));
  });

  it('kept: the text after the masked value survives', () => {
    expect(scrubbed('job boom password=ab#LEAK_JR3_HASHK retry')).toMatch(/ retry$/);
  });
});

describe('review r3 JR3-2: a URL inside free text is not parsed, only key=value scanned (RED)', () => {
  // Parse-first runs only when the WHOLE string has URL shape (redaction.ts:228, 298). A URL
  // in a message or a job name falls to the key=value fallback, which never decodes, so a
  // percent-encoded nested query (the very shape 855c227 fixed for url.query) leaks.
  it.each([
    [
      'job name with an encoded nested path',
      'boom GET /cb?next=%2Fcb%3Ftoken%3DLEAK_JR3_FTENC failed',
    ],
    [
      'error message with an encoded redirect',
      'fetch failed https://h.example/cb?redirect=https%3A%2F%2Fx%2Fcb%3Faccess_token%3DLEAK_JR3_FTREDIR status 500',
    ],
    [
      'env line with a userinfo password',
      'connect failed DATABASE_URL=postgres://app:LEAK_JR3_FTUI@db:5432/app',
    ],
  ])('masks the secret: %s', (_name, text) => {
    expect(scrubbed(text)).not.toContain(secretOf(text));
  });

  it('the production log line does not carry an encoded nested token in the message', () => {
    const { logger, raw } = capture();
    logger.info('boom GET /cb?next=%2Fcb%3Ftoken%3DLEAK_JR3_LINE failed');
    expect(raw()).toContain('unregistered message'); // S4: was the literal 'boom GET'
    expect(raw()).not.toContain('LEAK_JR3_LINE');
  });
});

describe('review r3 JR3-3: URL userinfo is masked only when the string also holds a "=" (RED)', () => {
  // maskQueryParams returns early on `!text.includes('=')` (redaction.ts:297), before the
  // USERINFO rule in maskUrl. The fix3 row adds `?a=1` to its URL, which is why it is green.
  it.each([
    ['postgres url', 'postgres://app:LEAK_JR3_UIPG@db:5432/app'],
    ['redis url', 'redis://:LEAK_JR3_UIREDIS@cache:6379/0'],
    ['https url without a query', 'https://user:LEAK_JR3_UIHTTP@h.example/p'],
  ])('masks the password: %s', (_name, text) => {
    expect(scrubbed(text)).not.toContain(secretOf(text));
  });
});

describe('review r3 JR3-4: util.inspect quotes a key with "-"; the colon scan never sees it (RED)', () => {
  // util.inspect prints `{ 'x-api-key': 'S' }`; COLON_PAIR needs the name right before `:`.
  it.each([
    ['x-api-key', "{ 'x-api-key': 'LEAK_JR3_INSPKEY' }"],
    ['proxy-authorization', "{ 'proxy-authorization': 'Basic LEAK_JR3_INSPPROXY' }"],
    ['set-cookie array', "{ 'set-cookie': [ 'sid=LEAK_JR3_INSPCOOKIE; Path=/' ] }"],
  ])('masks the value: %s', (_name, text) => {
    expect(scrubbed(text)).not.toContain(secretOf(text));
  });
});

describe('review r3 JR3-5: a sensitive query name with brackets (RED)', () => {
  // `token[]=`, `api_key[0]=` and a form-encoded `user%5Bpassword%5D=` are judged on the raw
  // name `token[]` / `user[password]`, which does not end with a sensitive suffix.
  it.each([
    ['array param in a request url', '/login?token[]=LEAK_JR3_BRARR&ok=1'],
    ['form-encoded nested name', '/login?user%5Bpassword%5D=LEAK_JR3_BRENC&ok=1'],
    ['form-encoded indexed name', '/login?api_key%5B0%5D=LEAK_JR3_BRIDX&ok=1'],
    ['array param in free text', 'job token[]=LEAK_JR3_BRFREE done'],
  ])('masks the value: %s', (_name, text) => {
    expect(scrubbed(text)).not.toContain(secretOf(text));
  });
});

describe('review r3 JR3-6: a nested query encoded twice (RED)', () => {
  // maskQueryString decodes each value once; `%252F...%253D` decodes to text with no `=`,
  // so the recursion stops and the depth bound (fail closed) is never reached.
  it('masks the nested token', () => {
    const text = '/cb?next=%252Fcb%253Ftoken%253DLEAK_JR3_DBLENC&ok=1';
    expect(scrubbed(text)).not.toContain('LEAK_JR3_DBLENC');
  });
});

describe('review r3 JR3-7: the JSON key scan is quadratic on a backslash run (RED)', () => {
  // JSON_KEY `(\\*)"...` (redaction.ts:310, 9517d1f) backtracks the whole run at every
  // start position. Measured: 20k chars 0.8 s, 40k 2.8 s, 80k 13 s. A request header of
  // backslashes stalls the event loop. Linear means a doubling costs about twice.
  it('scrubs a 40k backslash run in time linear in its length', () => {
    const time = (n: number): number => {
      const text = `"${'\\'.repeat(n)}`;
      const t = process.hrtime.bigint();
      redactValue(text);
      return Number(process.hrtime.bigint() - t) / 1e6;
    };
    time(1000); // warm up
    const small = time(10000);
    const large = time(40000);
    expect(large).toBeLessThan(250);
    expect(large / Math.max(small, 1)).toBeLessThan(8);
  });
});
