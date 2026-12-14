/* eslint-disable @typescript-eslint/no-explicit-any */
import { AppError, createLogger } from './index';

// Restart v2 (specs/j-v2.md), rule T3: log FIELDS are allow-listed. A closed key registry
// maps each allowed field key to a value policy (id/uuid, enum, number, boolean, bounded
// token per lane h's TOKEN grammar `^[A-Za-z][A-Za-z0-9_.:-]{0,63}$`, <= 8 digits, ASCII).
// A field that is not in the registry, or whose value fails its policy, is written as
// "[redacted]" with the KEY KEPT. Nested objects are flattened by key path.
//
// Decided on the parsed JSON line the sink received (field values), never on message text.
// Registry members this suite relies on are the fields the apps already log:
// `port`, `signal`, `id`, `name`, and the section 3.1 `http` object. A reviewer who finds
// the registry lacks one of them has found a coder error, not a test error.

const REDACTED = '[redacted]';

function capture() {
  const raw: string[] = [];
  const logger = createLogger({ level: 'trace', name: 'test-service' }, {
    write: (chunk: string) => void raw.push(chunk),
  } as never);
  return {
    logger,
    raw: () => raw.join(''),
    lines: () =>
      raw
        .join('')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Record<string, any>),
  };
}

// Every planted shape of reviews r1..r3 (specs/j-v2.md "Why"), as a text value.
// Each contains a LEAK_T3_ marker that must appear nowhere on the line.
const PLANTED_SHAPES: ReadonlyArray<readonly [string, string]> = [
  ['hash terminator', 'job boom password=ab#LEAK_T3_HASH retry'],
  ['colon value with hash', 'password: ab#LEAK_T3_HASHC'],
  ['JSON object after token=', 'token={"a":"LEAK_T3_EQJSON"} next'],
  ['inspect object after token=', "token={ value: 'LEAK_T3_EQOBJ' } next"],
  ['encoded nested path in free text', 'boom GET /cb?next=%2Fcb%3Ftoken%3DLEAK_T3_FTENC failed'],
  [
    'encoded redirect in free text',
    'fetch failed https://h.example/cb?redirect=https%3A%2F%2Fx%2Fcb%3Faccess_token%3DLEAK_T3_FTREDIR status 500',
  ],
  ['env line with userinfo', 'connect failed DATABASE_URL=postgres://app:LEAK_T3_FTUI@db:5432/app'],
  ['postgres userinfo', 'postgres://app:LEAK_T3_UIPG@db:5432/app'],
  ['redis userinfo', 'redis://:LEAK_T3_UIREDIS@cache:6379/0'],
  ['inspect quoted x-api-key', "{ 'x-api-key': 'LEAK_T3_INSPKEY' }"],
  ['inspect quoted proxy-authorization', "{ 'proxy-authorization': 'Basic LEAK_T3_INSPPROXY' }"],
  ['inspect set-cookie array', "{ 'set-cookie': [ 'sid=LEAK_T3_INSPCOOKIE; Path=/' ] }"],
  ['bracket array param', '/login?token[]=LEAK_T3_BRARR&ok=1'],
  ['form-encoded nested name', '/login?user%5Bpassword%5D=LEAK_T3_BRENC&ok=1'],
  ['form-encoded indexed name', '/login?api_key%5B0%5D=LEAK_T3_BRIDX&ok=1'],
  ['double-encoded nested query', '/cb?next=%252Fcb%253Ftoken%253DLEAK_T3_DBLENC&ok=1'],
  ['bearer header line', 'Authorization: Bearer LEAK_T3_BEARER'],
  ['digest header line', 'Authorization: Digest username="u", response="LEAK_T3_DIGEST"'],
  [
    'sigv4 header line',
    'Authorization: AWS4-HMAC-SHA256 Credential=AK/x, SignedHeaders=host, Signature=LEAK_T3_SIGV4',
  ],
  ['cookie line', 'Cookie: theme=dark; sid=LEAK_T3_COOKIE'],
  ['comma in value', '/cb?password=ab,LEAK_T3_COMMA&ok=1'],
  ['env header list', 'OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer LEAK_T3_OTLP'],
  ['json escaped twice', 'boom {\\"a\\":1,\\"token\\":\\"LEAK_T3_ESC2\\"} end'],
  ['inspect single quotes', "{ token: 'LEAK_T3_INSPSINGLE', ok: 1 }"],
  ['inspect double quotes', 'password: "LEAK_T3_INSPDOUBLE" done'],
  ['plain prose with a bare secret', 'the reset code is LEAK_T3_PROSE for this user'],
];

describe('T3: a field outside the registry is written as "[redacted]", key kept', () => {
  it('replaces the value of an unregistered top-level key and keeps the key', () => {
    const { logger, lines } = capture();
    logger.info({ note: 'harmless looking words', zzz_unlisted: 'v1' }, 'm');
    const line = lines()[0] as Record<string, unknown>;
    expect(line).toHaveProperty('note');
    expect(line).toHaveProperty('zzz_unlisted');
    expect(line.note).toBe(REDACTED);
    expect(line.zzz_unlisted).toBe(REDACTED);
  });

  it('flattens nested objects by key path: an unregistered leaf is redacted, the path kept', () => {
    const { logger, lines, raw } = capture();
    logger.info({ outer: { inner: { leaf: 'plain-nested-value' } } }, 'm');
    expect(raw()).not.toContain('plain-nested-value');
    const line = lines()[0] as Record<string, unknown>;
    expect(line).toHaveProperty('outer');
    const outer = JSON.stringify(line.outer);
    expect(outer).toContain(REDACTED);
    expect(outer).toContain('leaf');
  });

  it('applies the registry to arrays of values too', () => {
    const { logger, raw } = capture();
    logger.info({ items: ['plain-array-a', { k: 'plain-array-b' }] }, 'm');
    expect(raw()).not.toContain('plain-array-a');
    expect(raw()).not.toContain('plain-array-b');
  });

  it('applies the registry to child() bindings', () => {
    const { logger, raw, lines } = capture();
    logger.child({ tenant_note: 'plain-binding-value' }).info('m');
    expect(raw()).not.toContain('plain-binding-value');
    expect(lines()[0]).toHaveProperty('tenant_note');
  });

  it.each(PLANTED_SHAPES)('shape under an unregistered key: %s', (_name, text) => {
    const { logger, raw, lines } = capture();
    logger.info({ detail: text }, 'm');
    expect(raw()).not.toMatch(/LEAK_T3_/);
    expect((lines()[0] as Record<string, unknown>).detail).toBe(REDACTED);
  });
});

describe('T3: a registered key whose value fails its policy is written as "[redacted]"', () => {
  it.each(PLANTED_SHAPES)('shape under the registered token field `signal`: %s', (_name, text) => {
    const { logger, raw, lines } = capture();
    logger.info({ signal: text }, 'm');
    expect(raw()).not.toMatch(/LEAK_T3_/);
    expect((lines()[0] as Record<string, unknown>).signal).toBe(REDACTED);
  });

  it.each([
    ['whitespace', 'two words'],
    ['an equals sign', 'a=b'],
    ['a slash', 'a/b'],
    ['more than 64 chars', `a${'b'.repeat(64)}`],
    ['a leading digit', '1abc'],
    ['non-ASCII letters', 'sigtérm'],
    ['more than 8 digits in total', 'u4111x1111x1111x1111'],
    ['empty string', ''],
  ])('token policy refuses %s', (_name, value) => {
    const { logger, lines } = capture();
    logger.info({ signal: value }, 'm');
    expect((lines()[0] as Record<string, unknown>).signal).toBe(REDACTED);
  });

  it('number policy refuses a string, an object and a non-finite number', () => {
    const { logger, lines } = capture();
    logger.info({ port: '3000' }, 'a');
    logger.info({ port: { n: 3000 } }, 'b');
    logger.info({ port: Number.POSITIVE_INFINITY }, 'c');
    const out = lines();
    expect(out[0]?.port).toBe(REDACTED);
    expect(JSON.stringify(out[1]?.port)).not.toContain('3000');
    expect(out[2]?.port).toBe(REDACTED);
  });
});

describe('T3 controls: allowed fields with valid values are kept (the registry is not "redact everything")', () => {
  it('keeps a valid number and a valid token', () => {
    const { logger, lines } = capture();
    logger.info({ port: 3000, signal: 'SIGTERM' }, 'listening');
    const line = lines()[0] as Record<string, unknown>;
    expect(line.port).toBe(3000);
    expect(line.signal).toBe('SIGTERM');
  });

  it('keeps the section 3.1 envelope and the http object of a request line', () => {
    const { logger, lines } = capture();
    // Superseded (J5): `msg === 'request completed'` for any literal; the text is registered first.
    const Fixed = class extends (AppError as any) {
      static readonly message = 'request completed';
      readonly code = 'TEST_MSG';
      constructor() {
        super();
      }
    };
    void Fixed; // JR2: registered when the class is DEFINED
    logger.info(
      { http: { method: 'GET', route: '/items/:id', status: 200, duration_ms: 12 } },
      'request completed',
    );
    const line = lines()[0] as Record<string, any>;
    expect(line.msg).toBe('request completed');
    expect(line.level).toBe('info');
    expect(line.service).toBe('test-service');
    expect(line.http).toEqual({ method: 'GET', route: '/items/:id', status: 200, duration_ms: 12 });
  });
});
