/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { LogLine } from '@document-translator/shared-types';
import {
  AppError,
  SENSITIVE_KEYS,
  createLogger,
  isSensitiveKey,
  maskQueryParams,
  redactValue,
  resolveServiceName,
} from './index';

// Frozen acceptance tests for the telemetry lane, logger half: the sensitive-key list,
// the deep scrubber, the query masker, the final-line scrub in `hooks.streamWrite`
// and the one service-name resolver. Every row reads the RAW text a sink received
// (what a log collector would tail), never a call assertion.
//
// Pinned API (spec section 4): from '@document-translator/logger'
//   SENSITIVE_KEYS: readonly string[]            the whole-key list
//   isSensitiveKey(key: string): boolean         whole-key + suffix rule, normalised
//   redactValue(value: unknown): unknown        deep scrub (new value, input untouched)
//   maskQueryParams(text: string): string        masks name=value pairs, name in S
//   resolveServiceName(name?, env?): string      throws when neither is present

const CENSOR = '[redacted]';

// J5/J4 (specs/j-v3.md): a `msg` is written only when it is a registered fixed text; an AppError
// subclass's `static readonly message` is how a text is registered. Built over an `any` base so
// this file compiles before and after the J4 constructor change.
function registerLogMessage(text: string): void {
  const Fixed = class extends (AppError as any) {
    static readonly message = text;
    readonly code = 'TEST_MSG';
    constructor() {
      super();
    }
  };
  void Fixed; // JR2: registered when the class is DEFINED; no instance is ever built here
}

function capture(options: Parameters<typeof createLogger>[0] = {}) {
  const raw: string[] = [];
  const sink = {
    write(chunk: string): void {
      raw.push(chunk);
    },
  };
  const logger = createLogger({ level: 'trace', name: 'test-service', ...options }, sink);
  return {
    logger,
    raw: () => raw.join(''),
    lines: () =>
      raw
        .join('')
        .split('\n')
        .filter((l) => l.length > 0)
        .map((l) => JSON.parse(l) as Record<string, unknown>),
  };
}

const SENSITIVE_CASES = [
  'Authorization',
  'AUTHORIZATION',
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'Set-Cookie',
  'password',
  'passwd',
  'secret',
  'client_secret',
  'token',
  'access_token',
  'refresh_token',
  'id_token',
  'api_key',
  'apiKey',
  'Api-Key',
  'x-api-key',
  'private_key',
  'session',
  'sessionId',
  'email',
  'Email',
  'e-mail',
  'phone',
  'phone_number',
  'csrfToken',
  'x-csrf-token',
  'dbPassword',
  'clientSecret',
  'stripePrivateKey',
];

const RESTRAINT_CASES = [
  'author',
  'tokenCount',
  'passwordless',
  'maxTokens',
  'emailVerified',
  'requestId',
  'route',
  'trace_id',
  'span_id',
  'status',
];

describe('SENSITIVE_KEYS / isSensitiveKey (spec section 3)', () => {
  it.each(SENSITIVE_CASES)('treats %s as sensitive', (key) => {
    expect(isSensitiveKey(key)).toBe(true);
  });

  it.each(RESTRAINT_CASES)('does not treat %s as sensitive', (key) => {
    expect(isSensitiveKey(key)).toBe(false);
  });

  it('exports the coordinator whole-key list plus email, phone, phone_number', () => {
    const normalised = new Set(
      (SENSITIVE_KEYS as readonly string[]).map((k) => k.toLowerCase().replace(/[-_]/g, '')),
    );
    for (const required of [
      'authorization',
      'proxyauthorization',
      'cookie',
      'setcookie',
      'password',
      'passwd',
      'secret',
      'clientsecret',
      'token',
      'accesstoken',
      'refreshtoken',
      'idtoken',
      'apikey',
      'xapikey',
      'privatekey',
      'session',
      'sessionid',
      'email',
      'phone',
      'phonenumber',
    ]) {
      expect(normalised.has(required)).toBe(true);
    }
    // tel / mobile are not in either source list (spec section 3).
    expect(isSensitiveKey('tel')).toBe(false);
    expect(isSensitiveKey('mobile')).toBe(false);
  });
});

describe('redactValue (deep scrub)', () => {
  it('replaces the value of a sensitive key at any depth, including arrays of objects', () => {
    const input = {
      body: { user: { password: 'PW_DEEP', name: 'ok' } },
      users: [{ password: 'PW_A' }, { token: 'TK_B', keep: 'yes' }],
      keep: 'visible',
    };
    const out = redactValue(input) as Record<string, any>;
    const json = JSON.stringify(out);
    expect(json).not.toContain('PW_DEEP');
    expect(json).not.toContain('PW_A');
    expect(json).not.toContain('TK_B');
    expect(out.body.user.password).toBe(CENSOR);
    expect(out.body.user.name).toBe('ok');
    expect(out.users[0].password).toBe(CENSOR);
    expect(out.users[1].keep).toBe('yes');
    expect(out.keep).toBe('visible');
  });

  it('replaces the WHOLE value under a sensitive key, however nested', () => {
    const out = redactValue({ token: { nested: { deeper: 'LEAK_NESTED' } } }) as Record<
      string,
      unknown
    >;
    expect(out.token).toBe(CENSOR);
    expect(JSON.stringify(out)).not.toContain('LEAK_NESTED');
  });

  it('does not mutate its input', () => {
    const input = { password: 'PW_KEEP', nested: { token: 'TK_KEEP' } };
    redactValue(input);
    expect(input).toEqual({ password: 'PW_KEEP', nested: { token: 'TK_KEEP' } });
  });

  it('scrubs Maps and class instances with toJSON', () => {
    class Credentials {
      toJSON() {
        return { password: 'PW_TOJSON', label: 'cred' };
      }
    }
    const withMap = redactValue({
      m: new Map<string, unknown>([['password', 'PW_MAP']]),
      c: new Credentials(),
    });
    const json = JSON.stringify(withMap);
    expect(json).not.toContain('PW_MAP');
    expect(json).not.toContain('PW_TOJSON');
  });

  it('leaves non-sensitive structures deep-equal', () => {
    const input = { a: 1, b: 'x', c: [1, 2, { d: null }], author: 'me', tokenCount: 3 };
    expect(redactValue(input)).toEqual(input);
  });

  it('terminates on a cyclic structure without leaking the secret', () => {
    const cyclic: Record<string, unknown> = { password: 'PW_CYCLE', name: 'c' };
    cyclic.self = cyclic;
    let out: unknown;
    expect(() => {
      out = redactValue(cyclic);
    }).not.toThrow();
    expect(JSON.stringify(out ?? null)).not.toContain('PW_CYCLE');
  });
});

describe('maskQueryParams (bounded name=value exception)', () => {
  it('masks sensitive parameter values in a url, keeping the rest intact', () => {
    expect(maskQueryParams('/login?token=QV1&ok=1&password=PV2&email=a%40b.co')).toBe(
      `/login?token=${CENSOR}&ok=1&password=${CENSOR}&email=${CENSOR}`,
    );
  });

  it('masks a bare query string with no leading question mark (url.query form)', () => {
    expect(maskQueryParams('token=QV1&keep=1')).toBe(`token=${CENSOR}&keep=1`);
  });

  it('matches parameter names case-insensitively and with the suffix rule', () => {
    const out = maskQueryParams('/x?API_KEY=K1&csrfToken=C2&Access-Token=A3&dbPassword=D4');
    for (const leak of ['K1', 'C2', 'A3', 'D4']) {
      expect(out).not.toContain(leak);
    }
  });

  it('keeps non-sensitive and restraint parameters untouched', () => {
    const url = '/search?author=bob&tokenCount=5&passwordless=true&maxTokens=9&q=cats';
    expect(maskQueryParams(url)).toBe(url);
  });

  it('returns a string without any query unchanged', () => {
    expect(maskQueryParams('plain text')).toBe('plain text');
    expect(maskQueryParams('/just/a/path')).toBe('/just/a/path');
  });
});

describe('resolveServiceName (one resolver, no default literal)', () => {
  it('returns the explicit parameter', () => {
    expect(resolveServiceName('svc-a', {} as NodeJS.ProcessEnv)).toBe('svc-a');
  });

  it('lets the parameter win over SERVICE_NAME', () => {
    expect(resolveServiceName('svc-a', { SERVICE_NAME: 'svc-env' } as NodeJS.ProcessEnv)).toBe(
      'svc-a',
    );
  });

  it('falls back to SERVICE_NAME as the explicit deploy-plane source', () => {
    expect(resolveServiceName(undefined, { SERVICE_NAME: 'svc-env' } as NodeJS.ProcessEnv)).toBe(
      'svc-env',
    );
  });

  it.each([undefined, '', '   '])('throws when neither source is usable (%j)', (blank) => {
    const env = (blank === undefined ? {} : { SERVICE_NAME: blank }) as NodeJS.ProcessEnv;
    expect(() => resolveServiceName(undefined, env)).toThrow();
    expect(() => resolveServiceName(blank as string | undefined, env)).toThrow();
  });
});

describe('createLogger service identity', () => {
  const OLD_ENV = process.env;
  beforeEach(() => {
    process.env = { ...OLD_ENV };
    delete process.env.SERVICE_NAME;
  });
  afterAll(() => {
    process.env = OLD_ENV;
  });

  it('throws at construction with no name and no SERVICE_NAME', () => {
    expect(() => createLogger({ name: undefined })).toThrow();
    expect(() => createLogger()).toThrow();
  });

  it('stamps the caller-supplied name as `service`', () => {
    const { logger, lines } = capture({ name: 'caller-named' });
    logger.info('hello');
    expect(LogLine.parse(lines()[0]).service).toBe('caller-named');
  });

  it('does not construct a service-less logger when the module is merely imported', () => {
    jest.isolateModules(() => {
      expect(() => require('./index')).not.toThrow();
    });
  });
});

describe('final-line scrub (hooks.streamWrite): every carrier, read from the sink', () => {
  it.each(SENSITIVE_CASES)('scrubs key %s at the top level and three levels deep', (key) => {
    const { logger, raw, lines } = capture();
    logger.info({ [key]: 'LEAK_TOP', body: { user: { [key]: 'LEAK_DEEP' } } }, 'carrier');

    expect(raw()).not.toContain('LEAK_TOP');
    expect(raw()).not.toContain('LEAK_DEEP');
    const line = lines()[0] as Record<string, any>;
    expect(line[key]).toBe(CENSOR);
    expect(line.body.user[key]).toBe(CENSOR);
  });

  // Superseded (J5): the RESTRAINT rows pinned `VISIBLE_VALUE` (a token) as visible under
  // tokenCount, maxTokens, trace_id and span_id. Those four have closed grammars now (integer of
  // up to 9 digits; 32 / 16 lowercase hex): the token text is refused and the key kept. The rows
  // for the other keys (author, passwordless, emailVerified, requestId, route, status) are
  // unchanged, and the isSensitiveKey rows above still hold (the key names are not sensitive).
  const J5_CLOSED = new Set(['tokenCount', 'maxTokens', 'trace_id', 'span_id']);
  it.each(RESTRAINT_CASES.filter((k) => !J5_CLOSED.has(k)))('leaves key %s untouched', (key) => {
    const { logger, lines } = capture();
    logger.info({ [key]: 'VISIBLE_VALUE' }, 'restraint');
    expect(lines()[0]?.[key]).toBe('VISIBLE_VALUE');
  });

  it.each([...J5_CLOSED])('J5: key %s is not sensitive but refuses a token text', (key) => {
    const { logger, lines } = capture();
    logger.info({ [key]: 'VISIBLE_VALUE' }, 'restraint');
    expect(lines()[0]?.[key]).toBe(CENSOR);
  });

  it('reaches depth 2 (req.headers.authorization), which the old redact paths missed', () => {
    const { logger, raw } = capture();
    logger.info({ req: { headers: { authorization: 'Bearer LEAK_D2' } } }, 'depth two');
    expect(raw()).not.toContain('LEAK_D2');
  });

  it('scrubs own enumerable properties of an `err` (serializer output)', () => {
    const { logger, raw, lines } = capture();
    const err = Object.assign(new Error('boom'), {
      token: 'LEAK_ERR_TOKEN',
      config: { headers: { Authorization: 'Bearer LEAK_ERR_HDR' } },
    });
    logger.error({ err }, 'failed');

    expect(raw()).not.toContain('LEAK_ERR_TOKEN');
    expect(raw()).not.toContain('LEAK_ERR_HDR');
    const parsed = lines()[0] as Record<string, any>;
    // superseded (T5, specs/j-v2.md): `err.token === [redacted]` and `err.message === 'boom'`
    // pinned deny-list output; an err is {name, code, frames} (allowlist-t5-errors.test.ts).
    // The scrubbed line still satisfies the wire contract.
    expect(() => LogLine.parse(parsed)).not.toThrow();
  });

  it('scrubs child() bindings', () => {
    const { logger, raw } = capture();
    logger.child({ headers: { authorization: 'Bearer LEAK_CHILD' } }).info('child line');
    expect(raw()).not.toContain('LEAK_CHILD');
  });

  it('scrubs child bindings even when the child replaces formatters.log and formatters.bindings', () => {
    const { logger, raw } = capture();
    const child = logger.child(
      { token: 'LEAK_BINDING', headers: { cookie: 'sid=LEAK_COOKIE' } },
      { formatters: { log: (o) => o, bindings: (b) => b } },
    );
    child.info({ password: 'LEAK_LOGFIELD' }, 'child with formatters');
    expect(raw()).not.toContain('LEAK_BINDING');
    expect(raw()).not.toContain('LEAK_COOKIE');
    expect(raw()).not.toContain('LEAK_LOGFIELD');
  });

  it('a child cannot replace the parent hooks (pino child() reads no hooks option)', () => {
    const { logger, raw } = capture();
    const child = logger.child({ token: 'LEAK_HOOK_CHILD' }, { hooks: {} } as unknown as Parameters<
      typeof logger.child
    >[1]);
    child.info('hooks replaced?');
    expect(raw()).not.toContain('LEAK_HOOK_CHILD');
  });

  it('masks sensitive query parameters in a url field under a non-sensitive key', () => {
    const { logger, raw, lines } = capture();
    logger.info(
      { req: { url: '/cb?token=LEAK_Q1&ok=1&email=a%40b.co', method: 'GET' } },
      'incoming',
    );
    expect(raw()).not.toContain('LEAK_Q1');
    expect(raw()).not.toContain('a%40b.co');
    // superseded (T1/T3, specs/j-v2.md): `req.url === /cb?token=[redacted]&ok=1&email=[redacted]`
    // pinned the masked-URL shape; a raw URL is never logged (allowlist-t3-fields.test.ts,
    // apps/api allowlist-t1-t2-request-logs.test.ts).
    expect(lines()).toHaveLength(1);
  });

  it('masks a bare url.query-shaped field and a custom serializer output', () => {
    const { logger, raw } = capture({
      pino: {
        serializers: { req: (r: { url: string }) => ({ url: r.url }) },
      },
    });
    logger.info({ req: { url: '/s?password=LEAK_SER' }, 'url.query': 'token=LEAK_BARE' }, 'ser');
    expect(raw()).not.toContain('LEAK_SER');
    expect(raw()).not.toContain('LEAK_BARE');
  });

  it('emits exactly one JSON object per call, newline terminated, keys of the section 3.1 shape kept', () => {
    const { logger, raw, lines } = capture();
    // Superseded (J5): `first.msg === 'one'` pinned any literal as `msg`; only a registered fixed
    // text is written. 'one' is registered here through the one registry (an AppError static text).
    registerLogMessage('one');
    logger.info({ password: 'x' }, 'one');
    logger.warn('two');
    expect(raw().endsWith('\n')).toBe(true);
    expect(raw().split('\n').filter(Boolean)).toHaveLength(2);
    const first = LogLine.parse(lines()[0]);
    expect(first.msg).toBe('one');
    expect(LogLine.parse(lines()[1]).msg).toBe('unregistered message');
    expect(first.level).toBe('info');
    expect(first.service).toBe('test-service');
  });
});

describe('bypass of the setting itself', () => {
  it.each([
    ['redact: []', { redact: [] }],
    ['formatters: {}', { formatters: {} }],
    ['hooks: {}', { hooks: {} }],
    ['redact + formatters + hooks all replaced', { redact: [], formatters: {}, hooks: {} }],
  ])('options.pino with %s still emits a scrubbed line', (_label, pinoOptions) => {
    const { logger, raw } = capture({ pino: pinoOptions as never });
    logger.info(
      { token: 'LEAK_OPT_TOKEN', req: { headers: { authorization: 'Bearer LEAK_OPT_HDR' } } },
      'options bypass',
    );
    logger.error({ err: Object.assign(new Error('e'), { password: 'LEAK_OPT_ERR' }) }, 'err');
    expect(raw()).not.toContain('LEAK_OPT_TOKEN');
    expect(raw()).not.toContain('LEAK_OPT_HDR');
    expect(raw()).not.toContain('LEAK_OPT_ERR');
  });

  it('composes a caller streamWrite hook BEFORE ours, so it cannot reintroduce a secret', () => {
    const seen: string[] = [];
    const { logger, raw, lines } = capture({
      pino: {
        hooks: {
          streamWrite: (s: string) => {
            seen.push(s);
            return s.replace('"msg":', '"password":"LEAK_HOOK_INJECT","msg":');
          },
        },
      },
    });
    logger.info('hook composed');
    expect(seen).toHaveLength(1);
    expect(raw()).not.toContain('LEAK_HOOK_INJECT');
    expect((lines()[0] as any).password).toBe(CENSOR);
  });

  it('fails closed: an unparseable final line is replaced, never written raw', () => {
    const { logger, raw, lines } = capture({
      // A caller-supplied timestamp fragment that is not valid JSON makes the final
      // serialised line unparseable for the scrub.
      pino: { timestamp: () => ',"ts":LEAK_UNPARSEABLE_RAW' },
    });
    logger.info({ token: 'LEAK_UNPARSEABLE_TOKEN' }, 'cannot scrub');

    expect(raw()).not.toContain('LEAK_UNPARSEABLE_RAW');
    expect(raw()).not.toContain('LEAK_UNPARSEABLE_TOKEN');
    const replacement = lines();
    expect(replacement).toHaveLength(1);
    expect(replacement[0]?.level).toBe('error');
    expect(replacement[0]?.service).toBe('test-service');
  });
});
