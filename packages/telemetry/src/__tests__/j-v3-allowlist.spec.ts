import type { Attributes } from '@opentelemetry/api';
import { SpanStatusCode } from '@opentelemetry/api';
import {
  everything,
  exportOne,
  exportSpans,
  exportTable,
  LEAK_SHAPES,
  markerOf,
  mulberry32,
  randString,
  tableKeys,
} from './support/j-v3';

// Lane j restart v3 (specs/j-v3.md), J1: at the one choke point every span crosses (the
// RedactingSpanExporter) an attribute on a span, a span event, a link or the resource is
// DROPPED unless its key is in the closed table EXPORT_ATTRIBUTES AND its value matches that
// key's closed grammar. No free-text grammar. A dropped attribute is absent (not masked); the
// span keeps a count `redacted.count`.
//
// Assumed API (the spec names it, the shape is the coder's): `EXPORT_ATTRIBUTES` is exported from
// the package entry point, an object or a Map keyed by attribute key. These rows only read its
// KEYS; grammars are probed through the exporter, never through the table's internals.
//
// Property tests: fast-check is NOT a dependency here, so they are seeded-PRNG loops
// (mulberry32, fixed seed) of >= 5000 samples.
//
// Mutations for the reviewer (each must turn the named rows red):
//   J1  pass an unlisted key through (`out[key] = value` as in 7dc4506)   -> 'J1 property: nothing outside the table'
//   J1  keep the value when its grammar fails                              -> 'J1 property: table keys', 'J1 grammar'
//   J1  mask instead of drop (`[redacted]`)                                -> 'J1 dropped, not masked'
//   J1  drop `redacted.count`                                              -> 'J1 redacted.count'

const N = 5000;

// Values the closed grammars can produce: an integer, or a short token of letters, digits and
// `_ . : / - * { }` (enum member, UUID, 32/16 hex, route template). No space, no `= ? & # @ %`.
function isClosedForm(value: unknown): boolean {
  if (typeof value === 'number') return Number.isInteger(value);
  return typeof value === 'string' && /^[A-Za-z0-9_.:/*{}-]{1,200}$/.test(value);
}

// Attribute keys that are free-text carriers by construction; none may be in the table.
const FREE_TEXT_KEYS = [
  'url.full',
  'http.url',
  'http.target',
  'url.path',
  'url.query',
  'http.query',
  'user_agent.original',
  'http.user_agent',
  'server.address',
  'client.address',
  'http.host',
  'http.client_ip',
  'db.statement',
  'db.query.text',
  'http.request.header.user-agent',
  'http.request.header.x-request-id',
  'http.request.header.content-type',
];

describe('J1: EXPORT_ATTRIBUTES is one closed table', () => {
  it('is exported from the package entry point and is not empty', () => {
    expect(exportTable()).toBeDefined();
    expect(tableKeys().length).toBeGreaterThan(0);
  });

  it('is frozen (a caller cannot add a key at run time)', () => {
    const table = exportTable();
    expect(table instanceof Map || (typeof table === 'object' && Object.isFrozen(table))).toBe(
      true,
    );
  });

  it('lists the request method and the response status', () => {
    expect(tableKeys()).toEqual(
      expect.arrayContaining(['http.request.method', 'http.response.status_code']),
    );
  });

  it('lists no free-text carrier (host, address, path, query, user-agent, header text, statement)', () => {
    const keys = tableKeys();
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.filter((k) => FREE_TEXT_KEYS.includes(k))).toEqual([]);
  });
});

describe('J1 grammar: the request method and the response status', () => {
  it('keeps a valid method and status', async () => {
    const span = await exportOne((t) => {
      t.startSpan('op', {
        attributes: { 'http.request.method': 'GET', 'http.response.status_code': 200 },
      }).end();
    });
    expect(span.attributes['http.request.method']).toBe('GET');
    expect(span.attributes['http.response.status_code']).toBe(200);
  });

  it.each([
    ['method text with a query', 'GET /x?token=LEAK_T3_J1M'],
    ['method with a space', 'GE T'],
    ['method in lower case', 'get'],
    ['method that is not an HTTP method', 'RVJ3_METHOD'],
    ['method as a number', 7],
    ['status as text', '200 OK RVJ3_STATUS'],
    ['status as a numeric string', '200'],
    ['status out of range', 99999],
    ['status negative', -1],
    ['status fractional', 200.5],
  ])('drops %s (grammar fails: the key is absent)', async (label, value) => {
    const key = String(label).startsWith('status')
      ? 'http.response.status_code'
      : 'http.request.method';
    const span = await exportOne((t) => {
      t.startSpan('op', { attributes: { [key]: value as never } }).end();
    });
    expect(Object.keys(span.attributes)).not.toContain(key);
  });
});

describe('J1 dropped, not masked', () => {
  it('no exported value is the censor text and no dropped key remains', async () => {
    const span = await exportOne((t) => {
      t.startSpan('op', {
        attributes: {
          'http.request.header.authorization': 'Bearer RVJ3_DROP',
          'user.email': 'rvj3@victim.example',
          'app.note': 'plain words',
        },
      }).end();
    });
    expect(JSON.stringify(span.attributes)).not.toContain('[redacted]');
    for (const key of ['http.request.header.authorization', 'user.email', 'app.note']) {
      expect(Object.keys(span.attributes)).not.toContain(key);
    }
  });
});

describe('J1 redacted.count', () => {
  it('counts the attributes dropped from the span (unlisted keys and failed grammars)', async () => {
    const span = await exportOne((t) => {
      t.startSpan('op', {
        attributes: {
          'http.request.method': 'GET',
          'http.response.status_code': 'LEAK_T3_COUNT', // listed key, fails its grammar
          'app.one': 'a',
          'app.two': 'b',
        },
      }).end();
    });
    expect(span.attributes['http.request.method']).toBe('GET');
    expect(span.attributes['redacted.count']).toBe(3);
  });

  it('a caller-set `redacted.count` text is not exported', async () => {
    const span = await exportOne((t) => {
      t.startSpan('op', { attributes: { 'redacted.count': 'LEAK_T3_SPOOF' } }).end();
    });
    expect(everything(span)).not.toContain('LEAK_T3_SPOOF');
    expect(Number.isInteger(span.attributes['redacted.count'])).toBe(true);
  });
});

describe('J1 carriers: span, event, link and resource are all judged', () => {
  it('an event, a link and the resource drop what is outside the table', async () => {
    const span = await exportOne(
      (t) => {
        const linked = t.startSpan('linked');
        linked.end();
        const s = t.startSpan('op', {
          links: [{ context: linked.spanContext(), attributes: { 'link.note': 'RVJ3_LINK' } }],
        });
        s.addEvent('evt', { 'event.note': 'RVJ3_EVENT', 'http.request.method': 'GET' });
        s.end();
      },
      { 'service.name': 'test-service', 'deployment.region': 'RVJ3_RES', 'host.name': 'RVJ3_HOST' },
    );
    const all = everything(span);
    for (const m of ['RVJ3_LINK', 'RVJ3_EVENT', 'RVJ3_RES', 'RVJ3_HOST']) {
      expect(all).not.toContain(m);
    }
    expect(span.events[0]?.attributes?.['http.request.method']).toBe('GET');
  });
});

// JR4: the resource attribute `service.name` has the grammar ^[a-z][a-z0-9-]{0,62}$.
describe('J1 JR4: service.name grammar', () => {
  const nameOf = async (value: string): Promise<unknown> => {
    const span = await exportOne(
      (t) => {
        t.startSpan('op').end();
      },
      { 'service.name': value },
    );
    return span.resource.attributes['service.name'];
  };

  it.each(['test-service', 'a', 'api-2', `a${'b'.repeat(62)}`])('keeps %s', async (value) => {
    expect(await nameOf(value)).toBe(value);
  });

  it.each([
    ['upper case', 'Test-Service'],
    ['a leading digit', '1api'],
    ['a space', 'my service'],
    ['an underscore', 'my_service'],
    ['64 characters', `a${'b'.repeat(63)}`],
    ['text with a secret', 'svc token=RVJ3_SVC'],
    ['nothing', ''],
  ])('drops a name with %s', async (_label, value) => {
    expect(await nameOf(value)).toBeUndefined();
  });

  it('service.name is in the table', () => {
    expect(tableKeys()).toContain('service.name');
  });
});

// Every carrier the reviews planted, one shape at a time: the shape is placed under unlisted
// keys, under listed keys (failing the grammar), under the header-ish keys of RV2-2, as a route,
// on an event, a link and the resource, as the status message and as an exception name / code /
// message. None of it may reach the exported span.
describe('J1 REFUSE: every leak shape of r1-r3 and v2r1 stays refused', () => {
  it.each(LEAK_SHAPES)('%s', async (_name, text) => {
    const attrs: Attributes = {
      'app.note': text,
      'http.request.method': text,
      'http.response.status_code': text,
      'http.route': text,
      'url.path': text,
      'url.query': text,
      'url.full': text,
      'http.target': text,
      'server.address': text,
      'client.address': text,
      'http.host': text,
      'http.client_ip': text,
      'user_agent.original': text,
      'http.request.header.referer': text,
      'http.request.header.x-request-id': text,
      'db.statement': text,
      'redacted.count': text,
    };
    const err = new Error(text);
    const named = new Error('x');
    named.name = text;
    const coded = Object.assign(new Error('x'), { code: text });
    const spans = await exportSpans(
      (t) => {
        const linked = t.startSpan('linked');
        linked.end();
        const s = t.startSpan('op', {
          attributes: attrs,
          links: [{ context: linked.spanContext(), attributes: attrs }],
        });
        s.addEvent('evt', attrs);
        s.recordException(err);
        s.recordException(named);
        s.recordException(coded);
        s.setStatus({ code: SpanStatusCode.ERROR, message: text });
        s.end();
        // S8: a name built from the route attribute, and a name that IS the text, are free names
        t.startSpan('GET /raw', { attributes: attrs }).end();
        t.startSpan(`GET ${text}`).end();
        t.startSpan(text).end();
      },
      { 'service.name': 'test-service', 'app.resource': text },
    );
    const marker = markerOf(text);
    expect(marker.length).toBeGreaterThan(0);
    // every exported span (S3: by name, not the first one), names included
    expect(spans.length).toBeGreaterThanOrEqual(5);
    for (const span of spans) expect(everything(span)).not.toContain(marker);
  });
});

// S9: the resource identity keys the deploy plane stamps (the deploy identity), each with a closed
// grammar, are exported; every other resource key is dropped.
describe('J1 S9: service.version, deployment.environment and git.sha', () => {
  const resourceOf = async (attrs: Record<string, string>): Promise<Record<string, unknown>> => {
    const span = await exportOne(
      (t) => {
        t.startSpan('op').end();
      },
      { 'service.name': 'test-service', ...attrs },
    );
    return span.resource.attributes as Record<string, unknown>;
  };

  it('the three keys are in the table', () => {
    expect(tableKeys()).toEqual(
      expect.arrayContaining(['service.version', 'deployment.environment', 'git.sha']),
    );
  });

  it('keeps a valid value of each', async () => {
    const out = await resourceOf({
      'service.version': '1.2.3',
      'deployment.environment': 'production',
      'git.sha': 'abc1234',
    });
    expect(out['service.version']).toBe('1.2.3');
    expect(out['deployment.environment']).toBe('production');
    expect(out['git.sha']).toBe('abc1234');
  });

  // Superseded (ruling U3, review v3r2): `service.version` is `^\d{1,4}\.\d{1,4}\.\d{1,4}$`, so the
  // pre-release row `1.2.3-rc.1` moved to the refused list below.
  it.each([
    ['deployment.environment', 'test'],
    ['deployment.environment', 'staging'],
    ['git.sha', '0123456789abcdef0123456789abcdef01234567'],
  ])('keeps %s = %s', async (key, value) => {
    expect((await resourceOf({ [key]: value }))[key]).toBe(value);
  });

  it.each([
    ['service.version', 'v1 RVJ3_VER'],
    ['service.version', '1.2.3 token=RVJ3_VER2'],
    ['service.version', 'latest'],
    ['service.version', '1.2.3-rc.1'],
    ['service.version', '12345.0.0'],
    ['deployment.environment', 'prod RVJ3_ENV'],
    ['deployment.environment', 'my-secret-env'],
    ['git.sha', 'not hex RVJ3_SHA'],
    ['git.sha', 'ABCDEF1'],
    ['git.sha', 'abc12'],
    ['git.sha', 'ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZ'],
  ])('drops %s = %s (grammar fails)', async (key, value) => {
    expect(Object.keys(await resourceOf({ [key]: value }))).not.toContain(key);
  });

  it('drops every other resource key, including look-alikes of the three', async () => {
    const out = await resourceOf({
      'service.instance.id': 'RVJ3_INST',
      'service.namespace': 'rvj3-ns',
      'deployment.environment.name': 'production',
      'git.commit': 'abc1234',
      'host.name': 'RVJ3_HOST',
      'process.command_line': 'node --token RVJ3_CMD',
    });
    expect(
      Object.keys(out).filter((k) =>
        /^(service\.(instance|namespace)|deployment\.environment\.|git\.commit|host\.|process\.)/.test(
          k,
        ),
      ),
    ).toEqual([]);
  });
});

describe('J1 properties (seeded PRNG)', () => {
  const REAL_KEYS = [
    'http.request.method',
    'http.response.status_code',
    'http.route',
    'url.path',
    'url.query',
    'url.full',
    'server.address',
    'client.address',
    'user_agent.original',
    'http.request.header.authorization',
    'http.request.header.x-forwarded-for',
    'db.statement',
    'exception.message',
    'exception.type',
    'exception.stacktrace',
    'service.name',
    'status.message',
    'net.peer.name',
    'user.email',
    'app.tokenCount',
  ];

  function randKey(rng: () => number, table: string[]): string {
    const r = rng();
    if (r < 0.3 && table.length > 0) return table[Math.floor(rng() * table.length)] as string;
    if (r < 0.55) return REAL_KEYS[Math.floor(rng() * REAL_KEYS.length)] as string;
    const segs = 1 + Math.floor(rng() * 3);
    return Array.from(
      { length: segs },
      () => randString(rng, 8).replace(/[^A-Za-z0-9_-]/g, 'x') || 'k',
    ).join('.');
  }

  function randValue(rng: () => number, mark: string): Attributes[string] {
    const r = rng();
    if (r < 0.5) return `${mark} ${randString(rng, 40)}`;
    if (r < 0.6) return `${mark}`;
    if (r < 0.7) return Math.floor(rng() * 2 ** 31);
    if (r < 0.75) return rng() * 100;
    if (r < 0.8) return rng() < 0.5;
    if (r < 0.9) return [`${mark} a`, `${mark} b`];
    return `GET ${mark}`;
  }

  it('J1 property: nothing outside the table is ever exported (span, event, link, resource)', async () => {
    const table = tableKeys();
    expect(table.length).toBeGreaterThan(0);
    const allowedSpan = new Set([...table, 'redacted.count']);
    const allowedEvent = new Set([
      ...table,
      'exception.type',
      'exception.message',
      'exception.stacktrace',
    ]);
    const allowedResource = new Set([...table, 'service.name']);
    const rng = mulberry32(0x5eed10);
    let pairs = 0;
    let spanNo = 0;
    const violations: string[] = [];
    // one provider (one resource) per batch of spans: the resource is random per batch
    for (let batch = 0; batch < 60; batch++) {
      const resource: Record<string, string> = { 'service.name': 'test-service' };
      for (let i = 0; i < 4; i++) {
        resource[randKey(rng, table)] = `RVJ3P_R${batch}_${i} ${randString(rng, 20)}`;
        pairs += 1;
      }
      const spans = await exportSpans((t) => {
        for (let s = 0; s < 20; s++) {
          spanNo += 1;
          const mark = `RVJ3P_${spanNo}`;
          const attrs: Attributes = {};
          for (let i = 0; i < 3; i++) {
            attrs[randKey(rng, table)] = randValue(rng, mark);
            pairs += 1;
          }
          const evAttrs: Attributes = {};
          for (let i = 0; i < 2; i++) {
            evAttrs[randKey(rng, table)] = randValue(rng, mark);
            pairs += 1;
          }
          const linkAttrs: Attributes = {};
          linkAttrs[randKey(rng, table)] = randValue(rng, mark);
          pairs += 1;
          const linked = t.startSpan('linked');
          linked.end();
          const span = t.startSpan('op', {
            attributes: attrs,
            links: [{ context: linked.spanContext(), attributes: linkAttrs }],
          });
          span.addEvent('evt', evAttrs);
          span.setStatus({ code: SpanStatusCode.ERROR, message: `${mark} ${randString(rng, 30)}` });
          span.end();
        }
      }, resource);
      for (const span of spans) {
        if (span.name === 'linked') continue;
        const bad = (where: string, key: string, set: Set<string>, value: unknown): void => {
          if (!set.has(key)) violations.push(`${where} key ${key}`);
          else if (!isClosedForm(value)) violations.push(`${where} ${key} value ${String(value)}`);
        };
        for (const [k, v] of Object.entries(span.attributes)) bad('span', k, allowedSpan, v);
        for (const ev of span.events)
          for (const [k, v] of Object.entries(ev.attributes ?? {}))
            bad('event', k, allowedEvent, v);
        for (const l of span.links)
          for (const [k, v] of Object.entries(l.attributes ?? {})) bad('link', k, allowedSpan, v);
        for (const [k, v] of Object.entries(span.resource.attributes))
          bad('resource', k, allowedResource, v);
        if (/RVJ3P_/.test(everything(span))) violations.push(`marker leaked on ${span.name}`);
        if (String(span.status.message ?? '') !== '') violations.push('status.message not empty');
      }
    }
    expect(pairs).toBeGreaterThanOrEqual(N);
    expect(violations.slice(0, 10)).toEqual([]);
  }, 120_000);

  it('J1 property: table keys carry random strings, a value is exported only if its grammar matches', async () => {
    const table = tableKeys().filter((k) => !k.startsWith('exception.') && k !== 'redacted.count');
    expect(table.length).toBeGreaterThan(0);
    const rng = mulberry32(0x5eed11);
    const violations: string[] = [];
    let samples = 0;
    while (samples < N) {
      // S8: span names are closed, so the key and marker of sample i are NOT encoded in the name
      // (the old `key|mark` name); the span is named `j3q<i>` (registered by ./register-names) and
      // the sample is found by its position, spans being exported in the order they end.
      const sent: Array<[string, string]> = [];
      const spans = await exportSpans((t) => {
        for (let i = 0; i < 250; i++) {
          const key = table[Math.floor(rng() * table.length)] as string;
          const mark = `RVJ3Q_${samples + i}`;
          const value =
            rng() < 0.7
              ? `${mark} ${randString(rng, 30)}`
              : `${mark}${randString(rng, 12).replace(/\s/g, '')}`;
          sent.push([key, mark]);
          t.startSpan(`j3q${i}`, { attributes: { [key]: value } }).end();
        }
      });
      expect(spans).toHaveLength(250);
      samples += spans.length;
      for (const [i, span] of spans.entries()) {
        const [key, mark] = sent[i] as [string, string];
        const out = span.attributes[key];
        if (out === undefined) continue;
        if (String(out).includes(mark) || !isClosedForm(out))
          violations.push(`${key} = ${String(out)}`);
      }
    }
    expect(samples).toBeGreaterThanOrEqual(N);
    expect(violations.slice(0, 10)).toEqual([]);
  }, 120_000);

  it('J1 property: redacted.count equals the number of span attributes dropped', async () => {
    const table = tableKeys();
    const rng = mulberry32(0x5eed12);
    const violations: string[] = [];
    let spanNo = 0;
    for (let batch = 0; batch < 10; batch++) {
      const counts: number[] = [];
      const spans = await exportSpans((t) => {
        for (let i = 0; i < 100; i++) {
          spanNo += 1;
          const attrs: Attributes = {};
          const n = 1 + Math.floor(rng() * 5);
          for (let j = 0; j < n; j++)
            attrs[`${randKey(rng, table)}.u${j}`] = randValue(rng, `RVJ3C_${spanNo}`);
          counts.push(n);
          // S8: the registered names s1..s5 carry n, but the row reads n from `counts` by position
          t.startSpan(`s${n}`, { attributes: attrs }).end();
        }
      });
      for (const [i, span] of spans.entries()) {
        // every key above carries a `.uJ` suffix, so none can be in the table: all n are dropped
        const n = counts[i] as number;
        if (span.attributes['redacted.count'] !== n)
          violations.push(`${span.name}: ${String(span.attributes['redacted.count'])}`);
        if (Object.keys(span.attributes).some((k) => k !== 'redacted.count'))
          violations.push(`${span.name}: kept a key`);
      }
    }
    expect(violations.slice(0, 10)).toEqual([]);
  }, 120_000);
});
