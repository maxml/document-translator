/* eslint-disable @typescript-eslint/no-explicit-any */
import { exportSpans, LEAK_SHAPES, markerOf, mulberry32, randString } from './support/j-v3';
import * as telemetry from '../index';

// Lane j restart v3, ruling S8 (specs/j-v3.md): span and event NAMES are closed too. The class
// "pass-through by default" must not survive in names (they were still scrubbed free text).
//   - A span name is `<HTTP METHOD> <registered route template>`, or a name from a registered list
//     (`defineSpanNames`; instrumentation fixed names such as `pg.query`, `redis.command`).
//     Anything else is exported as "operation".
//   - An event name is `exception` or a registered name (`defineEventNames`). Anything else is
//     exported as "event".
//
// Assumed API (named by S8 and the coder's report): `defineSpanNames(names)`,
// `defineEventNames(names)` and `registerRouteTemplates(routes)` exported from the package entry
// point, each taking an iterable of strings.
//
// Mutations for the reviewer: pass the name through (`name: scrubText(name)` as before) -> every
// 'REFUSE' row and the property red; accept any `<METHOD> <text>` -> the route rows red; accept any
// event name -> the event rows red.

const api = telemetry as any;
const OPERATION = 'operation';
const EVENT = 'event';
const N = 5000;
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'TRACE', 'CONNECT'];

const SPAN_NAMES = ['j3.names.span.one', 'j3.names.span.two'];
const EVENT_NAMES = ['j3.names.event.one', 'j3.names.event.two'];
const ROUTES = ['/j3-items/:id', '/j3-items/:id/parts/:part', '/j3-health'];

beforeAll(() => {
  api.defineSpanNames?.(SPAN_NAMES);
  api.defineEventNames?.(EVENT_NAMES);
  api.registerRouteTemplates?.(ROUTES);
});

async function spanNames(names: string[]): Promise<string[]> {
  const spans = await exportSpans((t) => {
    for (const n of names) t.startSpan(n).end();
  });
  return spans.map((s) => s.name);
}

async function eventNames(names: string[]): Promise<string[]> {
  const spans = await exportSpans((t) => {
    const s = t.startSpan('op');
    for (const n of names) s.addEvent(n);
    s.end();
  });
  const op = spans.find((s) => s.name === 'op') ?? spans[spans.length - 1];
  return (op?.events ?? []).map((e) => e.name);
}

describe('S8: the registration functions exist', () => {
  it.each(['defineSpanNames', 'defineEventNames', 'registerRouteTemplates'])(
    '%s is exported from the package entry point',
    (fn) => {
      expect(typeof api[fn]).toBe('function');
    },
  );
});

describe('S8 span names', () => {
  it('keeps a name from the registered list', async () => {
    expect(await spanNames(SPAN_NAMES)).toEqual(SPAN_NAMES);
  });

  it.each(METHODS)('keeps `%s <registered route template>`', async (method) => {
    const names = ROUTES.map((r) => `${method} ${r}`);
    expect(await spanNames(names)).toEqual(names);
  });

  it.each([
    ['a concrete path of a registered route', 'GET /j3-items/42'],
    ['a route that is not registered', 'GET /j3-unregistered/:id'],
    ['a registered route with a query', 'GET /j3-items/:id?token=RVJ3_NAMEQ'],
    ['a registered route with a fragment', 'GET /j3-items/:id#RVJ3_FRAG'],
    ['a lower-case method', 'get /j3-items/:id'],
    ['a word that is not an HTTP method', 'FETCH /j3-items/:id'],
    ['two spaces', 'GET  /j3-items/:id'],
    ['a trailing space', 'GET /j3-items/:id '],
    ['a trailing newline and text', 'GET /j3-items/:id\nRVJ3_NL'],
    ['a registered route alone (no method)', '/j3-items/:id'],
    ['a registered name with a suffix', 'j3.names.span.one RVJ3_SUFFIX'],
    ['a registered name in another case', 'J3.NAMES.SPAN.ONE'],
    ['the empty string', ''],
    ['a bare method', 'GET'],
    ['a free name', 'process job for user bob@victim.example'],
  ])('REFUSE %s: exported as "operation"', async (_label, name) => {
    expect(await spanNames([name])).toEqual([OPERATION]);
  });

  it.each(LEAK_SHAPES)(
    'REFUSE the leak shape as a span name and as a route suffix: %s',
    async (_n, text) => {
      const out = await spanNames([text, `GET ${text}`, `GET /j3-items/${text}`]);
      expect(out).toEqual([OPERATION, OPERATION, OPERATION]);
      expect(out.join('').includes(markerOf(text))).toBe(false);
    },
  );

  it('a 1 MB name is exported as "operation", with none of it', async () => {
    const out = await spanNames([`RVJ3_BIGNAME${'x'.repeat(1024 * 1024)}`]);
    expect(out).toEqual([OPERATION]);
  }, 60_000);

  it('a name registered later is kept from then on; an unregistered one is still refused', async () => {
    expect(await spanNames(['j3.names.late'])).toEqual([OPERATION]);
    api.defineSpanNames?.(['j3.names.late']);
    expect(await spanNames(['j3.names.late'])).toEqual(['j3.names.late']);
  });
});

describe('S8 event names', () => {
  it('keeps `exception` (what recordException writes)', async () => {
    const spans = await exportSpans((t) => {
      const s = t.startSpan('op');
      s.recordException(new Error('x'));
      s.end();
    });
    const op = spans.find((s) => s.name === 'op') ?? spans[spans.length - 1];
    expect(op?.events.map((e) => e.name)).toEqual(['exception']);
  });

  it('keeps a registered event name', async () => {
    expect(await eventNames(EVENT_NAMES)).toEqual(EVENT_NAMES);
  });

  it.each([
    ['a free name', 'user bob@victim.example logged in'],
    ['`exception` in another case', 'Exception'],
    ['`exception` with a suffix', 'exception RVJ3_EVSUFFIX'],
    ['a registered name with a suffix', 'j3.names.event.one RVJ3_EVSUFFIX'],
    ['a SPAN name (the lists are separate)', 'j3.names.span.one'],
    ['a route form', 'GET /j3-items/:id'],
    ['the empty string', ''],
  ])('REFUSE %s: exported as "event"', async (_label, name) => {
    expect(await eventNames([name])).toEqual([EVENT]);
  });

  it.each(LEAK_SHAPES)('REFUSE the leak shape as an event name: %s', async (_n, text) => {
    const out = await eventNames([text]);
    expect(out).toEqual([EVENT]);
    expect(out.join('').includes(markerOf(text))).toBe(false);
  });
});

describe('S8 properties (seeded PRNG, 5000 samples each)', () => {
  function pick<T>(rng: () => number, list: readonly T[]): T {
    return list[Math.floor(rng() * list.length)] as T;
  }

  it('span name: exported iff registered or `<METHOD> <registered route>`, else "operation"', async () => {
    const rng = mulberry32(0x5eed30);
    const sent: string[] = [];
    for (let i = 0; i < N; i++) {
      const r = rng();
      let name: string;
      if (r < 0.15) name = pick(rng, SPAN_NAMES);
      else if (r < 0.35) name = `${pick(rng, METHODS)} ${pick(rng, ROUTES)}`;
      else if (r < 0.45) name = `${pick(rng, METHODS)} ${pick(rng, ROUTES)}${randString(rng, 6)}`;
      else if (r < 0.55) name = `${pick(rng, SPAN_NAMES)}${randString(rng, 4)}`;
      else if (r < 0.7) name = `${pick(rng, METHODS)} ${randString(rng, 30)}`;
      else name = `RVJ3N${i} ${randString(rng, 40)}`;
      sent.push(name);
    }
    const registered = new Set([
      ...SPAN_NAMES,
      ...METHODS.flatMap((m) => ROUTES.map((r) => `${m} ${r}`)),
    ]);
    const out: string[] = [];
    for (let i = 0; i < N; i += 500) out.push(...(await spanNames(sent.slice(i, i + 500))));
    expect(out).toHaveLength(N);
    const bad = out
      .map((n, i) => {
        const want = registered.has(sent[i] as string) ? sent[i] : OPERATION;
        return n === want ? null : `#${i} ${JSON.stringify(sent[i])} -> ${JSON.stringify(n)}`;
      })
      .filter((m): m is string => m !== null);
    expect(bad.slice(0, 5)).toEqual([]);
  }, 120_000);

  it('event name: exported iff `exception` or registered, else "event"', async () => {
    const rng = mulberry32(0x5eed31);
    const sent: string[] = [];
    for (let i = 0; i < N; i++) {
      const r = rng();
      if (r < 0.2) sent.push(pick(rng, EVENT_NAMES));
      else if (r < 0.3) sent.push('exception');
      else if (r < 0.45) sent.push(`${pick(rng, EVENT_NAMES)}${randString(rng, 4)}`);
      else sent.push(`RVJ3E${i} ${randString(rng, 40)}`);
    }
    const registered = new Set([...EVENT_NAMES, 'exception']);
    const out: string[] = [];
    // 100 events per span: the SDK's default event count limit is 128
    for (let i = 0; i < N; i += 100) out.push(...(await eventNames(sent.slice(i, i + 100))));
    expect(out).toHaveLength(N);
    const bad = out
      .map((n, i) => {
        const want = registered.has(sent[i] as string) ? sent[i] : EVENT;
        return n === want ? null : `#${i} ${JSON.stringify(sent[i])} -> ${JSON.stringify(n)}`;
      })
      .filter((m): m is string => m !== null);
    expect(bad.slice(0, 5)).toEqual([]);
  }, 120_000);
});
