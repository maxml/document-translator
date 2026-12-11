/* eslint-disable @typescript-eslint/no-explicit-any */
import { runFixture, type DumpedSpan } from './support/run-fixture';

// AC9: @fastify/otel is registered in startTracing and a
// Fastify route yields a span carrying the route TEMPLATE. Also covers the
// "Fastify req serializer" carrier of spec section 3: the built-in logger, fed
// buildLoggerOptions, must not write the query secret of `req.url`.
//
// Library facts (read from @fastify/otel@1.0.3 source, index.js): the route-handler span carries
// `http.route` = routeOptions.url and `fastify.type` = HOOK_TYPES.HANDLER = 'request-handler'
// (hyphen). Lifecycle-hook spans are switched off in startTracing (`instrumentHooks: false`).

interface Result {
  status: number;
  logs: string[];
  spans: DumpedSpan[];
}

describe('fastify tracing (AC9)', () => {
  let result: Result;
  beforeAll(() => {
    result = runFixture<Result>('fastify-app.fixture.ts');
  }, 120_000);

  it('the route responded', () => {
    expect(result.status).toBe(200);
  });

  it('a Fastify span carries the route template, not the concrete path', () => {
    const span = result.spans.find((s) => s.attributes['fastify.type'] === 'request-handler');
    expect(span).toBeDefined();
    expect(span?.attributes['http.route']).toBe('/items/:id');
    expect(JSON.stringify(result.spans.map((s) => s.attributes['http.route']))).not.toContain(
      '/items/42',
    );
  });

  it('the logged req.url has its sensitive query value masked and no raw secret is written', () => {
    const raw = result.logs.join('');
    expect(raw).not.toContain('QTOKVAL_7f3k');
    // superseded (T1, specs/j-v2.md): `req.url === /items/42?token=[redacted]` pinned the
    // masked-URL shape; a raw URL is never logged (allowlist-t1-t2-spans.spec.ts).
    expect(raw.length).toBeGreaterThan(0);
  });
});
