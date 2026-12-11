/* eslint-disable @typescript-eslint/no-explicit-any */
import { runFixture, type DumpedSpan } from './support/run-fixture';
import { V } from './fixtures/values';

// AC1 (lane j, guard class): one real HTTP request through the PRODUCTION
// startTracing and a real logger. Reads the raw log text and the whole exported
// span JSON (attributes, events, links, resource, name, status) and asserts that no
// fixture VALUE appears anywhere, with positive assertions that the sinks are
// non-empty for THIS request (server span matched by route, log line matched by
// trace id), so an empty sink cannot pass.

interface Result {
  logs: string[];
  spans: DumpedSpan[];
}

const SECRET_VALUES = [
  V.authorizationRaw,
  V.cookieRaw,
  V.password,
  V.email,
  V.phone,
  V.queryToken,
  V.bodyMarker,
  V.otlpHeader,
  V.ingestToken,
  V.resourceSecret,
];

describe('redaction end to end (AC1)', () => {
  let result: Result;
  let rawLogs: string;
  let rawSpans: string;
  let serverSpan: DumpedSpan | undefined;

  beforeAll(() => {
    result = runFixture<Result>('redaction-app.fixture.ts');
    rawLogs = result.logs.join('');
    rawSpans = JSON.stringify(result.spans);
    // Superseded (J1): `url.path === '/login'` located the span, but url.path is free text and is
    // not exported. The one POST server span of this fixture is found by kind and method.
    serverSpan = result.spans.find(
      (s) => s.kind === 1 && s.attributes['http.request.method'] === 'POST',
    );
  }, 120_000);

  it('the sinks are non-empty for this request: its server span and the log line with the same trace id', () => {
    expect(serverSpan).toBeDefined();
    const lines = result.logs
      .join('')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, any>);
    const incoming = lines.find((l) => l.msg === 'incoming');
    expect(incoming).toBeDefined();
    expect(incoming?.trace_id).toBe(serverSpan?.traceId);
    expect(lines.find((l) => l.msg === 'child line')?.trace_id).toBe(serverSpan?.traceId);
    expect(result.spans.find((s) => s.name === 'user-span')).toBeDefined();
  });

  it.each(SECRET_VALUES)('value %s appears in no log line', (value) => {
    expect(rawLogs).not.toContain(value);
  });

  it.each(SECRET_VALUES)(
    'value %s appears in no exported span (any key, any depth, resource included)',
    (value) => {
      expect(rawSpans).not.toContain(value);
    },
  );

  it('log carriers are replaced, not dropped: header, child binding and body fields read [redacted]', () => {
    const lines = result.logs
      .join('')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, any>);
    const incoming = lines.find((l) => l.msg === 'incoming') as Record<string, any>;
    expect(incoming.req.headers.authorization).toBe('[redacted]');
    expect(incoming.req.headers.cookie).toBe('[redacted]');
    // superseded (T3, specs/j-v2.md): `req.url === /login?token=[redacted]` pinned the
    // masked-URL shape; an unregistered field is "[redacted]" whole.
    expect(incoming.user.password).toBe('[redacted]');
    expect(incoming.user.email).toBe('[redacted]');
    expect(incoming.user.phone).toBe('[redacted]');
    const child = lines.find((l) => l.msg === 'child line') as Record<string, any>;
    expect(child.headers.authorization).toBe('[redacted]');
  });

  // Superseded (J1): the row was "span carriers are replaced, not dropped" and pinned the
  // `[redacted]` and `/login?token=[redacted]` values. Span carriers outside the table are absent.
  it('span carriers outside the table are dropped, not masked', () => {
    const user = result.spans.find((s) => s.name === 'user-span') as DumpedSpan;
    for (const key of [
      'http.request.header.authorization',
      'http.request.header.cookie',
      'user.email',
      'app.target',
    ]) {
      expect(Object.keys(user.attributes)).not.toContain(key);
    }
    expect(
      Object.keys(user.events.find((e) => e.name === 'login')?.attributes ?? {}),
    ).not.toContain('event.password');
    // instrumentation-http puts the query on the server span by default.
    // superseded (T1, specs/j-v2.md): `url.query === token=[redacted]` pinned the masked-query
    // shape; url.query is replaced by the SET of names (allowlist-t1-t2-spans.spec.ts).
  });

  it('restraint: identity, route, method and status are not redacted', () => {
    expect(serverSpan?.attributes['http.request.method']).toBe('POST');
    expect(serverSpan?.attributes['http.response.status_code']).toBe(200);
    // Superseded (J1): `url.path === '/login'` pinned the pass-through of the concrete path.
    expect(Object.keys(serverSpan?.attributes ?? {})).not.toContain('url.path');
    expect(serverSpan?.resource['service.name']).toBe('test-service');
  });
});
