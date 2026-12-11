/* eslint-disable @typescript-eslint/no-explicit-any */
import { createLogger, redactValue } from './index';

// Reviewer tests, lane j code review round 1 (head 310a2cd). Every assertion reads the
// RAW text the sink received (or the scrubber's output), never the call arguments.

function capture() {
  const raw: string[] = [];
  const logger = createLogger({ level: 'trace', name: 'test-service' }, {
    write: (chunk: string) => void raw.push(chunk),
  } as never);
  return { logger, raw: () => raw.join('') };
}

describe('review r1: JSON text in a string, non-scalar value under a sensitive key (RED)', () => {
  // The coder's claim: `maskJsonPairs` masks a sensitive key inside JSON carried in a
  // string (axios `err.config.data`, JR10 ruling). Its value pattern only knows quoted
  // strings and bare scalars, so an object or array value is cut at its first `"`
  // and everything inside it is written raw: `{"token":"[redacted]""LEAK"]}`.
  it.each([
    ['object value', '{"user":"u1","password":{"current":"LEAK_JSON_OBJ"}}', 'LEAK_JSON_OBJ'],
    ['array value', '{"token":["LEAK_JSON_ARR"],"ok":1}', 'LEAK_JSON_ARR'],
  ])('redactValue masks a %s under a sensitive key', (_name, text, secret) => {
    expect(JSON.stringify(redactValue(text))).not.toContain(secret);
  });

  it('the production log line does not carry it (axios-shaped err.config.data)', () => {
    const { logger, raw } = capture();
    const err = Object.assign(new Error('Request failed with status code 401'), {
      config: { url: '/oauth/token', data: '{"refresh_token":["LEAK_AXIOS_ARR"]}' },
    });
    logger.error({ err }, 'upstream call failed');
    // Superseded (J5, ruling S4): the literal `msg` is no longer written (unregistered).
    expect(raw()).toContain('unregistered message');
    expect(raw()).not.toContain('LEAK_AXIOS_ARR');
  });
});

describe('review r1: name=value whose value has a space (RED, needs a ruling)', () => {
  // `OTEL_EXPORTER_OTLP_HEADERS` in its documented form (apps/api/.env.example:20,
  // `Authorization=Bearer <token>`): QUERY_PAIR ends the value at whitespace, so the
  // output is `Authorization=[redacted] <token>`: the name is masked, the secret is not.
  it('masks the whole bearer credential, not only the scheme word', () => {
    const { logger, raw } = capture();
    logger.info({ otlpHeaders: 'Authorization=Bearer LEAK_BEARER_TAIL' }, 'exporter config');
    expect(raw()).toContain('unregistered message'); // S4: was the literal 'exporter config'
    expect(raw()).not.toContain('LEAK_BEARER_TAIL');
  });
});

describe('review r1: child() rows the cheap pino `redact` cannot hide (green; red under AC4 mutation 4)', () => {
  // The frozen child rows (redaction.test.ts:324-347) use `authorization`, `password`
  // and `token` at depth <= 1: pino's own `redact` (REDACT_PATHS, kept as an "extra")
  // masks those, so they stay green when the final-line scrub is moved back to
  // `formatters.log` (re-applied in review r1: they did not go red). These rows use
  // keys and depths outside REDACT_PATHS, so only the final-line scrub holds them.
  it('scrubs a depth-2 child binding outside REDACT_PATHS', () => {
    const { logger, raw } = capture();
    logger.child({ ctx: { headers: { 'x-api-key': 'LEAK_CHILD_D2' } } }).info('child d2');
    expect(raw()).toContain('unregistered message'); // S4: was the literal 'child d2'
    expect(raw()).not.toContain('LEAK_CHILD_D2');
  });

  it('scrubs a child that replaces formatters.log, for a key outside REDACT_PATHS', () => {
    const { logger, raw } = capture();
    const child = logger.child({ who: { email: 'leak-child@example.test' } }, {
      formatters: { log: (o: Record<string, unknown>) => o },
    } as any);
    child.info({ session: 'LEAK_CHILD_SESSION' }, 'child fmt');
    expect(raw()).toContain('unregistered message'); // S4: was the literal 'child fmt'
    expect(raw()).not.toContain('leak-child@example.test');
    expect(raw()).not.toContain('LEAK_CHILD_SESSION');
  });
});
