import { createLogger, maskQueryParams, redactValue } from './index';

// Restart v2 (specs/j-v2.md), rule T6 (defence in depth, not the guarantee): the final-line
// scrub stays; every string is truncated to 1024 chars BEFORE any processing; every regex is
// linear: a test runs 100k-char adversarial inputs under 50 ms each.
//
// Review r3 JR3-7 measured the current JSON key scan at 20k/40k/80k backslashes = 0.8/2.8/13 s.
// Timing is the best of three runs after a warm-up so one GC pause is not a failure, while a
// quadratic scan (seconds) still is.

const N = 100_000;
const LIMIT_MS = 50;

function bestOf3Ms(fn: () => unknown): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 3; i++) {
    const t = process.hrtime.bigint();
    fn();
    best = Math.min(best, Number(process.hrtime.bigint() - t) / 1e6);
  }
  return best;
}

const ADVERSARIAL: ReadonlyArray<readonly [string, string]> = [
  ['quote then backslashes (JR3-7 shape)', `"${'\\'.repeat(N)}`],
  ['escaped quotes', '\\"'.repeat(N / 2)],
  ['quote backslash quote runs', `"${'\\'.repeat(1000)}`.repeat(N / 1001)],
  ['repeated name=', 'a='.repeat(N / 2)],
  ['repeated password=', 'password='.repeat(N / 9)],
  ['repeated token: ', 'token: '.repeat(N / 7)],
  ['name characters without a separator', 'a'.repeat(N)],
  ['percent runs', '%25'.repeat(N / 3)],
  ['nested encoded query', '?a=%3Fb=%3Fc='.repeat(Math.ceil(N / 13))],
  ['open brackets', '['.repeat(N)],
  ['open braces', '{'.repeat(N)],
  ['open braces with a key', '{ token: '.repeat(N / 9)],
  ['quotes only', '"'.repeat(N)],
  ['apostrophes with colons', "':".repeat(N / 2)],
  ['whitespace', ' '.repeat(N)],
  ['newlines', '\n'.repeat(N)],
  ['cookie pairs', 'Cookie: '.concat('a=1; '.repeat(N / 5))],
  ['authorization line', `Authorization: ${'"'.repeat(N)}`],
  ['dots and dashes in a name', `${'a-.'.repeat(N / 3)}=`],
  ['url with many query separators', `/p?${'&'.repeat(N)}`],
  ['userinfo shape', `http://${'a:'.repeat(N / 2)}@h`],
];

describe('T6: every regex is linear: a 100k-char adversarial input takes under 50 ms', () => {
  it.each(ADVERSARIAL)('redactValue on %s', (_name, input) => {
    expect(input.length).toBeGreaterThanOrEqual(N - 1000);
    redactValue(input.slice(0, 2000)); // warm up
    expect(bestOf3Ms(() => redactValue(input))).toBeLessThan(LIMIT_MS);
  });

  it.each(ADVERSARIAL)('maskQueryParams on %s', (_name, input) => {
    maskQueryParams(input.slice(0, 2000)); // warm up
    expect(bestOf3Ms(() => maskQueryParams(input))).toBeLessThan(LIMIT_MS);
  });

  it('a whole log line carrying 100k adversarial characters is written under 50 ms', () => {
    const logger = createLogger({ level: 'trace', name: 'test-service' }, {
      write: () => undefined,
    } as never);
    const input = `"${'\\'.repeat(N)}`;
    logger.info({ note: input }, 'warm');
    expect(bestOf3Ms(() => logger.info({ note: input }, 'x'))).toBeLessThan(LIMIT_MS);
  });

  it('scales linearly: ten times the input costs far less than a hundred times the time', () => {
    const time = (n: number): number => bestOf3Ms(() => redactValue(`"${'\\'.repeat(n)}`));
    time(1000);
    const small = Math.max(time(10_000), 0.05);
    const large = time(100_000);
    // truncation makes both about equal; a quadratic scan makes the ratio about 100
    expect(large / small).toBeLessThan(30);
  });
});

describe('T6: every string is truncated to 1024 chars before any processing', () => {
  it('redactValue shortens a long plain string to at most 1024 chars (and keeps a prefix)', () => {
    const out = String(redactValue('x'.repeat(5000)));
    expect(out.length).toBeLessThanOrEqual(1024 + 16); // room for a one-word truncation marker
    expect(out.length).toBeGreaterThan(900);
    expect(out.startsWith('x'.repeat(900))).toBe(true);
  });

  it('truncates strings inside objects and arrays too', () => {
    const out = JSON.stringify(redactValue({ a: ['y'.repeat(5000)], b: { c: 'z'.repeat(5000) } }));
    expect(out.length).toBeLessThan(2 * (1024 + 64) + 64);
  });

  it('a string exactly at the limit is not shortened', () => {
    const text = 'k'.repeat(1024);
    expect(String(redactValue(text))).toBe(text);
  });

  it('the log line a 5000-char user-agent-like value produces carries at most 1024 chars of it', () => {
    const raw: string[] = [];
    const logger = createLogger({ level: 'trace', name: 'test-service' }, {
      write: (c: string) => void raw.push(c),
    } as never);
    logger.info({ note: 'q'.repeat(5000) }, 'm'.repeat(5000));
    const line = raw.join('');
    expect(line).not.toContain('q'.repeat(1100));
    expect(line).not.toContain('m'.repeat(1100));
  });

  it('truncation comes BEFORE processing: a secret after char 1024 is cut, never scanned', () => {
    // A secret placed after the limit must not appear in the output at all (it was cut off).
    const out = String(redactValue(`${'a '.repeat(600)}password=LEAK_T6_AFTER_LIMIT`));
    expect(out).not.toContain('LEAK_T6_AFTER_LIMIT');
    expect(out.length).toBeLessThanOrEqual(1024 + 16);
  });
});

describe('T6: the final-line scrub stays (the T3 policy is the guarantee, this is the second wall)', () => {
  it('still masks a sensitive key at any depth on a line', () => {
    const raw: string[] = [];
    const logger = createLogger({ level: 'trace', name: 'test-service' }, {
      write: (c: string) => void raw.push(c),
    } as never);
    logger.info({ a: { b: { authorization: 'Bearer LEAK_T6_WALL' } } }, 'm');
    expect(raw.join('')).not.toContain('LEAK_T6_WALL');
  });
});
