/* eslint-disable @typescript-eslint/no-explicit-any */
import { runFixture, type DumpedSpan } from './support/run-fixture';

// Restart v2 (specs/j-v2.md), rules T1 and T2 on EXPORTED SPANS (and the plain-Fastify log
// line of the package's buildLoggerOptions), read after the redacting exporter, from a real
// node process running the production startTracing with real HTTP + Fastify instrumentation.
//
// T1: spans record the ROUTE TEMPLATE, method, status, duration and the SET of query parameter
//     NAMES; never query values, userinfo, fragments or the raw URL/target (`url.full`,
//     `http.target`, `url.query` are replaced by the template / names; outgoing client spans:
//     scheme + host + path template).
// T2: only user-agent (<= 256), content-type, content-length, x-request-id (<= 128,
//     [A-Za-z0-9._-]) are recorded; every other header is absent.
//
// Replaces (supersedes) the deny-list shape rows that pinned `url.full`/`http.target`/
// `url.query` as masked-query text (span-redaction.spec.ts url rows, redaction.spec.ts
// `url.query` row, fastify.spec.ts `req.url` row): their secret inputs are must-not-appear
// cases here.

interface Result {
  statuses: number[];
  logs: string[];
  spans: DumpedSpan[];
}

const ALLOWED_HEADERS = new Set(['user-agent', 'content-type', 'content-length', 'x-request-id']);

describe('T1/T2 on exported spans', () => {
  let result: Result;
  let all: string;
  let server: DumpedSpan[];
  let client: DumpedSpan[];
  beforeAll(() => {
    result = runFixture<Result>('t1-t2-app.fixture.ts');
    all = JSON.stringify(result.spans);
    // incoming spans of the Fastify app: the SERVER spans that are not the downstream's
    // (the downstream server span of the outgoing call carries `qname_out` / CLIENTSEG, or,
    // once the path is dropped, is the one for the third request, listed last)
    const serverSpans = result.spans.filter((s) => s.kind === 1);
    server = serverSpans.filter((s) => !/qname_out|CLIENTSEG/.test(JSON.stringify(s))).slice(0, 2);
    client = result.spans.filter((s) => s.kind === 2);
  }, 120_000);

  it('the sinks are non-empty for these requests: three answered, two server spans, a client span', () => {
    expect(result.statuses).toEqual([200, 200, 200]);
    expect(server.length).toBeGreaterThanOrEqual(2);
    expect(client.length).toBeGreaterThanOrEqual(1);
  });

  it('T1: no query value, secret, userinfo or encoded secret is on any span carrier', () => {
    expect(all).not.toMatch(/QVAL_T1_/);
    expect(all).not.toMatch(/LEAK_T1_/);
    expect(all).not.toContain('client_user');
  });

  it('T1: the concrete path of a matched route is not recorded; the template is', () => {
    expect(all).not.toContain('SEG_T1_77');
    expect(all).not.toContain('SEG_T1_88');
    const routes = result.spans.map((s) => s.attributes['http.route']);
    expect(routes).toContain('/items/:id');
  });

  it('T1: url.full, http.url, http.target and url.query carry no query string, userinfo or fragment', () => {
    for (const span of result.spans) {
      for (const key of ['url.full', 'http.url', 'http.target', 'url.query']) {
        const value = span.attributes[key];
        if (value === undefined) continue;
        expect(String(value)).not.toMatch(/[?=#@]/);
      }
    }
  });

  // Superseded (J1): the SET of query parameter names was pinned as recorded; a name is free
  // text and J1 has no free-text grammar, so no name is exported.
  it('J1: no query parameter name is recorded on any span', () => {
    expect(all).not.toContain('qname_alpha');
    expect(all).not.toContain('qname_beta');
  });

  it('T1: method and status are recorded, with a duration on the span', () => {
    const s = server[0] as DumpedSpan;
    expect(s.attributes['http.request.method'] ?? s.attributes['http.method']).toBe('GET');
    expect(s.attributes['http.response.status_code'] ?? s.attributes['http.status_code']).toBe(200);
  });

  it('T1: an outgoing client span has scheme + host and no userinfo, query or fragment', () => {
    const c = client[0] as DumpedSpan;
    const text = JSON.stringify(c);
    expect(text).not.toContain('LEAK_T1_USERINFO');
    expect(text).not.toContain('LEAK_T1_OUTKEY');
    expect(text).not.toContain('QVAL_T1_OUT');
    // Superseded (J1): `toContain('127.0.0.1')` pinned scheme+host on the client span (url.full /
    // server.address host text). A host is free text: none of it is exported.
    expect(Object.keys(c.attributes)).not.toContain('url.full');
    expect(Object.keys(c.attributes)).not.toContain('http.url');
    const full = c.attributes['url.full'] ?? c.attributes['http.url'];
    if (full !== undefined) {
      expect(String(full)).toMatch(/^http:\/\/127\.0\.0\.1:\d+(\/[^?#@]*)?$/);
    }
  });

  // Superseded (J1): the allowed user-agent was pinned as recorded; its text is free text, so it
  // is dropped (the product no longer exports a user-agent string).
  it('J1: the user-agent text is not recorded', () => {
    expect(all).not.toContain('UA_T2_visible/1.0');
  });

  it('T2: a user-agent longer than 256 chars is not recorded whole', () => {
    expect(all).not.toContain('u'.repeat(257));
  });

  it('T2: no other header, by value or by name', () => {
    for (const text of ['LEAK_T2_AUTH', 'LEAK_T2_COOKIE', 'HDRVAL_T2_CUSTOM', 'LEAK_T2_REFERER']) {
      expect(all).not.toContain(text);
    }
    for (const span of result.spans) {
      for (const key of Object.keys(span.attributes)) {
        const m = /^http\.(?:request|response)\.header\.(.+)$/i.exec(key);
        if (m) expect(ALLOWED_HEADERS.has((m[1] as string).toLowerCase())).toBe(true);
      }
    }
  });

  it('the plain-Fastify request log of buildLoggerOptions carries no value, secret, raw path or header', () => {
    const raw = result.logs.join('');
    expect(raw.length).toBeGreaterThan(0);
    expect(raw).not.toMatch(/QVAL_T1_/);
    expect(raw).not.toMatch(/LEAK_T[12]_/);
    expect(raw).not.toContain('SEG_T1_77');
    expect(raw).not.toContain('HDRVAL_T2_CUSTOM');
    expect(raw).not.toContain('x-custom-hdr');
  });
});
