/* eslint-disable @typescript-eslint/no-explicit-any */
import * as logPkg from './index';
import { AppError, createLogger, isFixedMessage, serializeError } from './index';

// Lane j restart v3 (specs/j-v3.md), logger half: J4 (AppError: one static message per class)
// and J5 (`msg` is a registered fixed text; closed grammars for tokenCount, maxTokens, trace_id,
// span_id and id). Read from the RAW line the sink received.
//
// Registration contract (ruling JR2): a text becomes a registered `msg` text when an AppError
// subclass carrying it as `static readonly message` is DEFINED (its static initialisation block
// registers it), never when an instance is first built; texts with no error class are registered
// with `defineMessages([...] as const)` from the logger. No row here depends on construction
// order. AppError classes are built over an `any` base so the rows that do not test the TYPE of J4
// compile before and after the change; `defineAppError` is the one place that would need an
// explicit registration call if the static block cannot be reached from a class expression.
//
// Property tests: fast-check is NOT a dependency of this repo, so they are seeded-PRNG loops of
// 5000 samples (mulberry32, fixed seed: a red run is reproducible).
//
// One mutation per rule (for the reviewer), each must turn a named row red:
//   J4  AppError constructor takes `message` again          -> 'J4' rows
//   J5  FIELD_REGISTRY.msg back to `message` (any string)    -> 'J5 msg' rows and the property
//   J5  tokenCount/maxTokens back to `scalar`                -> 'J5 grammar' rows and the property
//   J5  trace_id/span_id back to `either(hex, token)`        -> same
//   J5  id back to `UUID | DIGITS | token | safe integer`    -> same (JR6: UUID any case, or an integer of up to 9 digits)

const REDACTED = '[redacted]';
const UNREGISTERED = 'unregistered message';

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

let classCounter = 0;
/** An AppError subclass with `static readonly message = text`, constructed once (registered). */
function defineAppError(text: unknown, code = 'J_TEST'): new (...args: any[]) => Error {
  const n = classCounter++;
  const Base = AppError as any;
  const C = class extends Base {
    static readonly message = text;
    readonly code = code;
    constructor(...args: any[]) {
      super(...args);
    }
  };
  Object.defineProperty(C, 'name', { value: `JTestError${n}` });
  return C as never;
}
function registered(text: string): void {
  defineAppError(text); // registered at definition (JR2), no instance
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ALPHABET =
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 \n\t=?&#/:@%\\"\'{}[]()_-.,;:<>|~+!*';
function randString(rng: () => number, maxLen: number): string {
  const len = Math.floor(rng() * (maxLen + 1));
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHABET[Math.floor(rng() * ALPHABET.length)];
  return s;
}
function randHex(rng: () => number, len: number, upper = false): string {
  let s = '';
  for (let i = 0; i < len; i++)
    s += (upper ? '0123456789ABCDEF' : '0123456789abcdef')[Math.floor(rng() * 16)];
  return s;
}
const uuid = (rng: () => number): string =>
  `${randHex(rng, 8)}-${randHex(rng, 4)}-${randHex(rng, 4)}-${randHex(rng, 4)}-${randHex(rng, 12)}`;

// Every leak shape of reviews r1-r3 (specs/j-v2.md "Why") and v2 review r1 (RV2-1..RV2-9). Each
// carries a marker that must appear nowhere on the line.
const LEAK_SHAPES: ReadonlyArray<readonly [string, string]> = [
  ['hash terminator', 'job boom password=ab#LEAK_T3_HASH retry'],
  ['colon value with hash', 'password: ab#LEAK_T3_HASHC'],
  ['JSON object after token=', 'token={"a":"LEAK_T3_EQJSON"} next'],
  ['inspect object after token=', "token={ value: 'LEAK_T3_EQOBJ' } next"],
  ['encoded nested path', 'boom GET /cb?next=%2Fcb%3Ftoken%3DLEAK_T3_FTENC failed'],
  [
    'encoded redirect',
    'fetch failed https://h.example/cb?redirect=https%3A%2F%2Fx%2Fcb%3Faccess_token%3DLEAK_T3_FTREDIR status 500',
  ],
  ['env line with userinfo', 'connect failed DATABASE_URL=postgres://app:LEAK_T3_FTUI@db:5432/app'],
  ['postgres userinfo', 'postgres://app:LEAK_T3_UIPG@db:5432/app'],
  ['redis userinfo', 'redis://:LEAK_T3_UIREDIS@cache:6379/0'],
  ['inspect quoted x-api-key', "{ 'x-api-key': 'LEAK_T3_INSPKEY' }"],
  ['inspect set-cookie array', "{ 'set-cookie': [ 'sid=LEAK_T3_INSPCOOKIE; Path=/' ] }"],
  ['bracket array param', '/login?token[]=LEAK_T3_BRARR&ok=1'],
  ['form-encoded nested name', '/login?user%5Bpassword%5D=LEAK_T3_BRENC&ok=1'],
  ['double-encoded nested query', '/cb?next=%252Fcb%253Ftoken%253DLEAK_T3_DBLENC&ok=1'],
  ['bearer header line', 'Authorization: Bearer LEAK_T3_BEARER'],
  ['cookie line', 'Cookie: theme=dark; sid=LEAK_T3_COOKIE'],
  ['env header list', 'OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer LEAK_T3_OTLP'],
  ['json escaped twice', 'boom {\\"a\\":1,\\"token\\":\\"LEAK_T3_ESC2\\"} end'],
  ['plain prose with a bare secret', 'the reset code is LEAK_T3_PROSE for this user'],
  ['v2r1 multipart field name', 'unsupported multipart field: RVJ2_STATUS_FIELD'],
  ['v2r1 reset path token', '/reset-password/RvjTwoPathSecretToken'],
  ['v2r1 forwarded host', 'for=rvj2-header-secret-host;host=rvj2-header-secret-host'],
  ['v2r1 route with query', '/cb?next=RVJ2_ROUTE_VALUE'],
  ['v2r1 code text', 'upstream rejected api key RVJ2_EXC_CODE for bob'],
  ['v2r1 frame-shaped message line', 'bad upstream reply:\n    at RVJ2_STACK_MSG:1:1'],
  ['v2r1 msg carrier', 'login for bob reset code RVJ2_FIELD_MSG'],
  ['v2r1 PAT', 'ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZaBcDeF1234 RVJ3_PAT'],
  ['v2r1 card number', '4111111111111111 RVJ3_CARD'],
];
const MARKER =
  /LEAK_T3_[A-Z0-9]+|RVJ2_[A-Z_]+|RvjTwoPathSecretToken|rvj2-header-secret-host|RVJ3_[A-Z]+/;
const markerOf = (text: string): string => (MARKER.exec(text) ?? [''])[0] as string;

// ---------------------------------------------------------------------------------------- J4
describe('J4: AppError carries one static message per class (runtime check at registration, i.e. at class definition)', () => {
  // Superseded (ruling JS1): "a subclass with no static message cannot be DEFINED" is not
  // observable: a class body with no static member runs no code at definition. Replaced by a throw
  // at CONSTRUCTION here, and by the repo scan in j-v3-app-error-scan.test.ts (every AppError
  // subclass in packages/ and apps/ declares `static readonly message`).
  it('a subclass that declares no static message throws when it is constructed', () => {
    class None extends (AppError as any) {
      readonly code = 'J4_NONE';
      constructor() {
        super();
      }
    }
    expect(() => new None()).toThrow();
  });

  it.each([
    ['an empty string', ''],
    ['a number', 42],
    ['undefined', undefined],
  ])('a static message that is %s cannot be defined', (_label, value) => {
    expect(() => defineAppError(value)).toThrow();
  });

  it('the instance message is the class static text', () => {
    const C = defineAppError('j4 static text a');
    expect(new C().message).toBe('j4 static text a');
    expect(new C().message).toBe('j4 static text a');
  });

  it('a subclass that passes interpolated text to super throws or keeps the static text', () => {
    const C = defineAppError('j4 static text b');
    const Interp = class extends (C as any) {
      constructor(who: string) {
        super(`no account for ${who}`);
      }
    };
    let built: Error | undefined;
    try {
      built = new Interp('rvj3-interp@victim.example');
    } catch {
      return;
    }
    expect(built.message).not.toContain('rvj3-interp@victim.example');
  });

  it('construction with an argument never changes the message', () => {
    const C = defineAppError('j4 static text c');
    let built: Error | undefined;
    try {
      built = new C('rvj3-arg@victim.example');
    } catch {
      return;
    }
    expect(built.message).toBe('j4 static text c');
  });

  it('the registry holds class -> text from DEFINITION: no instance was built, the text is a fixed message; an unseen text is not', () => {
    defineAppError('j4 registry text d');
    expect(isFixedMessage('j4 registry text d')).toBe(true);
    expect(isFixedMessage('j4 text nobody registered')).toBe(false);
    expect(isFixedMessage('rvj3-arg@victim.example')).toBe(false);
  });

  // The readers (L8): the registry is read by the log line and by serializeError.
  it('the log line and serializeError write the static text and nothing the instance was given later', () => {
    const C = defineAppError('j4 reader text e');
    const e = new C();
    e.message = 'rvj3 mutated message RVJ3_MUT';
    const { logger, raw, lines } = capture();
    logger.error({ err: new C() }, 'x');
    expect((lines()[0] as any).err.message).toBe('j4 reader text e');
    logger.error({ err: e }, 'x');
    expect(raw()).not.toContain('RVJ3_MUT');
    expect(JSON.stringify(serializeError(e))).not.toContain('RVJ3_MUT');
    expect(serializeError(new C()).message).toBe('j4 reader text e');
  });

  it('a plain Error, a look-alike name and an unconstructed text never write a message', () => {
    const lookalike = Object.assign(new Error('rvj3 lookalike RVJ3_LOOK'), { name: 'AppError' });
    expect(JSON.stringify(serializeError(lookalike))).not.toContain('RVJ3_LOOK');
    expect(serializeError(new Error('rvj3 plain RVJ3_PLAIN')).message).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------- J5
describe('J5 msg: only a registered fixed text is written, else "unregistered message"', () => {
  it('writes a registered text as it is', () => {
    registered('j5 registered text one');
    const { logger, lines } = capture();
    logger.info('j5 registered text one');
    expect(lines()[0]?.msg).toBe('j5 registered text one');
  });

  it('writes a text registered with defineMessages([...] as const), no error class involved (JR2)', () => {
    const define = (logPkg as any).defineMessages as
      ((m: readonly string[]) => unknown) | undefined;
    expect(typeof define).toBe('function');
    define?.(['j5 defined message one', 'j5 defined message two'] as const);
    const { logger, lines } = capture();
    logger.info('j5 defined message one');
    logger.info('j5 defined message two');
    logger.info('j5 defined message three');
    expect(lines().map((l) => l.msg)).toEqual([
      'j5 defined message one',
      'j5 defined message two',
      UNREGISTERED,
    ]);
  });

  it('replaces an unregistered literal', () => {
    const { logger, lines } = capture();
    logger.info('j5 text that nobody registered');
    expect(lines()[0]?.msg).toBe(UNREGISTERED);
  });

  it('replaces a registered text that had an argument interpolated by pino', () => {
    registered('j5 registered with arg');
    const { logger, raw, lines } = capture();
    logger.info('j5 registered with arg %s', 'RVJ3_PINOARG');
    expect(raw()).not.toContain('RVJ3_PINOARG');
    expect(lines()[0]?.msg).toBe(UNREGISTERED);
  });

  it('replaces a `msg` key in the fields object (the T4 lint allows a lone object)', () => {
    const { logger, raw, lines } = capture();
    logger.info({ msg: 'login for bob reset code RVJ2_FIELD_MSG' });
    expect(raw()).not.toContain('RVJ2_FIELD_MSG');
    expect(lines()[0]?.msg).toBe(UNREGISTERED);
  });

  it.each(LEAK_SHAPES)('REFUSE as msg: %s', (_name, text) => {
    const { logger, raw, lines } = capture();
    logger.info(text);
    logger.warn({ msg: text });
    expect(raw()).not.toContain(markerOf(text));
    for (const line of lines()) expect(line.msg).toBe(UNREGISTERED);
  });
});

describe('J5 logger.error(err): the AppError text, or "error"', () => {
  it('a plain Error writes msg "error" and none of its message', () => {
    const { logger, raw, lines } = capture();
    logger.error(new Error('connect to db.internal failed for user RVJ2_PINO_MSG'));
    expect(raw()).not.toContain('RVJ2_PINO_MSG');
    expect(lines()[0]?.msg).toBe('error');
  });

  it('an AppError subclass writes its static text as msg', () => {
    const C = defineAppError('j5 app error text');
    const { logger, lines } = capture();
    logger.error(new C());
    expect(lines()[0]?.msg).toBe('j5 app error text');
  });

  it.each(LEAK_SHAPES)('REFUSE as an error message: %s', (_name, text) => {
    const { logger, raw, lines } = capture();
    logger.error(new Error(text));
    logger.error({ err: new Error(text) }, 'x');
    expect(raw()).not.toContain(markerOf(text));
    expect(lines()[0]?.msg).toBe('error');
  });
});

describe('J5 grammar: tokenCount, maxTokens, trace_id, span_id and id take closed forms only', () => {
  const PAT = 'ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZaBcDeF1234';
  const HEX32 = '0af7651916cd43dd8448eb211c80319c';
  const HEX16 = 'b7ad6b7169203331';
  const UUID = '123e4567-e89b-42d3-a456-426614174000';

  it.each([
    ['tokenCount', 0],
    ['tokenCount', 123456789],
    ['maxTokens', 4096],
    ['trace_id', HEX32],
    ['span_id', HEX16],
    ['id', UUID],
    ['id', UUID.toUpperCase()], // JR6: case-insensitive
    ['id', 0],
    ['id', 42],
    ['id', 999999999],
  ])('keeps %s = %p', (key, value) => {
    const { logger, lines } = capture();
    logger.info({ [key]: value }, 'usage');
    expect(lines()[0]?.[key]).toBe(value);
  });

  it.each([
    ['tokenCount', PAT],
    ['maxTokens', PAT],
    ['trace_id', PAT],
    ['span_id', PAT],
    ['tokenCount', 1234567890],
    ['tokenCount', -1],
    ['maxTokens', 1.5],
    ['tokenCount', '42'],
    ['trace_id', HEX32.toUpperCase()],
    ['trace_id', HEX32 + '0'],
    ['trace_id', HEX16],
    ['span_id', HEX32],
    ['span_id', HEX16.toUpperCase()],
    ['id', 4111111111111111],
    ['id', 1000000000],
    ['id', -1],
    ['id', 1.5],
    ['id', '380501234567'],
    ['id', 'abc'],
    ['id', `${UUID}x`],
  ])('REFUSE %s = %p (key kept, value written as [redacted])', (key, value) => {
    const { logger, raw, lines } = capture();
    logger.info({ [key]: value }, 'usage');
    expect(lines()[0]?.[key]).toBe(REDACTED);
    if (typeof value === 'string' && value.length > 12) expect(raw()).not.toContain(value);
  });

  it.each(LEAK_SHAPES)('REFUSE under every closed key: %s', (_name, text) => {
    const { logger, raw, lines } = capture();
    logger.info(
      { tokenCount: text, maxTokens: text, trace_id: text, span_id: text, id: text },
      'u',
    );
    expect(raw()).not.toContain(markerOf(text));
    const line = lines()[0] as Record<string, unknown>;
    for (const key of ['tokenCount', 'maxTokens', 'trace_id', 'span_id', 'id']) {
      expect(line[key]).toBe(REDACTED);
    }
  });
});

// ------------------------------------------------------------------------------- properties
describe('J5 properties (seeded PRNG, 5000 samples each)', () => {
  const N = 5000;

  it('msg: every line carries a registered text or "unregistered message", never random text', () => {
    const pool = ['j5 prop text one', 'j5 prop text two', 'j5 prop text three'];
    for (const t of pool) registered(t);
    const rng = mulberry32(0x5eed01);
    const { logger, lines } = capture();
    const expected: string[] = [];
    for (let i = 0; i < N; i++) {
      const registeredPick = rng() < 0.2;
      const text = registeredPick
        ? (pool[Math.floor(rng() * pool.length)] as string)
        : randString(rng, 80);
      expected.push(pool.includes(text) ? text : UNREGISTERED);
      if (i % 2 === 0) logger.info(text);
      else logger.warn({ msg: text });
    }
    const out = lines().map((l) => l.msg);
    expect(out).toHaveLength(N);
    // compared one by one: a failing run prints the first mismatches, not two 5000-entry arrays
    const bad = out
      .map((m, i) =>
        m === expected[i] ? null : `#${i}: ${String(m)} (want ${String(expected[i])})`,
      )
      .filter((m): m is string => m !== null);
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('logger.error(random Error): msg is "error" and no message text is written', () => {
    const rng = mulberry32(0x5eed02);
    const { logger, raw, lines } = capture();
    const marks: string[] = [];
    for (let i = 0; i < N; i++) {
      const mark = `RVJ3Z${i}Z`;
      marks.push(mark);
      logger.error(new Error(`${mark} ${randString(rng, 60)}`));
    }
    const text = raw();
    expect(lines().every((l) => l.msg === 'error')).toBe(true);
    for (const m of marks) expect(text.includes(m)).toBe(false);
  });

  it('the five closed fields: a value is written iff it matches its grammar', () => {
    const rng = mulberry32(0x5eed03);
    const keys = ['tokenCount', 'maxTokens', 'trace_id', 'span_id', 'id'] as const;
    const ok = {
      tokenCount: (v: unknown) =>
        typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 999_999_999,
      maxTokens: (v: unknown) =>
        typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 999_999_999,
      trace_id: (v: unknown) => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v),
      span_id: (v: unknown) => typeof v === 'string' && /^[0-9a-f]{16}$/.test(v),
      // JR6: a canonical dashed UUID (any case) or a non-negative integer of up to 9 digits
      id: (v: unknown) =>
        (typeof v === 'string' &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) ||
        (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 999_999_999),
    };
    const gen = (key: (typeof keys)[number]): unknown => {
      const r = rng();
      if (r < 0.25) {
        // a valid value for this key
        if (key === 'trace_id') return randHex(rng, 32);
        if (key === 'span_id') return randHex(rng, 16);
        if (key === 'id')
          return rng() < 0.4
            ? Math.floor(rng() * 1_000_000_000)
            : rng() < 0.5
              ? uuid(rng).toUpperCase()
              : uuid(rng);
        return Math.floor(rng() * 1_000_000_000);
      }
      if (r < 0.4) return Math.floor(rng() * 2 ** 40) * (rng() < 0.3 ? -1 : 1) || 1;
      if (r < 0.5) return rng() * 1000 + 0.5;
      if (r < 0.6) return randHex(rng, Math.floor(rng() * 40), rng() < 0.5);
      if (r < 0.7) return `${uuid(rng)}${randString(rng, 3)}`;
      if (r < 0.75) return rng() < 0.5;
      if (r < 0.8) return `ghp_${randString(rng, 30)}`;
      if (r < 0.85) return String(Math.floor(rng() * 1e16));
      return randString(rng, 50);
    };
    const { logger, lines } = capture();
    const sent: Array<[string, unknown]> = [];
    for (let i = 0; i < N; i++) {
      const key = keys[Math.floor(rng() * keys.length)] as (typeof keys)[number];
      const value = gen(key);
      sent.push([key, value]);
      logger.info({ [key]: value }, 'p');
    }
    const out = lines();
    expect(out).toHaveLength(N);
    let kept = 0;
    out.forEach((line, i) => {
      const [key, value] = sent[i] as [(typeof keys)[number], unknown];
      if (ok[key](value)) {
        kept += 1;
        expect(line[key]).toBe(value);
      } else {
        expect(line[key]).toBe(REDACTED);
      }
    });
    // the generator really exercises both branches
    expect(kept).toBeGreaterThan(N * 0.15);
    expect(kept).toBeLessThan(N * 0.5);
  });

  it('serializeError: a plain Error never has a message, whatever its text', () => {
    const rng = mulberry32(0x5eed04);
    for (let i = 0; i < N; i++) {
      const s = serializeError(new Error(randString(rng, 80)));
      expect(s.message).toBeUndefined();
    }
  });
});
