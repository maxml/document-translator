import { runFixture, type DumpedSpan } from './support/run-fixture';

// Reviewer test, lane j code review round 1 (head 310a2cd). RED on that head.
//
// tracing.ts:166 `ignoreOutgoingRequestHook: (request) => hasHeader(request.headers,
// 'traceparent')` was added to make propagation.spec green: its fixture's in-process
// CALLER request carries a hand-set traceparent that the instrumented client would
// overwrite. The production effect: a service that forwards inbound headers (proxy,
// BFF) makes no client span and passes the ORIGINAL caller's traceparent on, so the
// downstream server span hangs off the caller and this service's work is missing from
// the path. Before this change (4648d16, plain `new HttpInstrumentation()`) the
// outbound call got this process's client span id. The fixture sends the caller
// request on a raw socket, so it holds whatever the hook does.

interface Result {
  spans: DumpedSpan[];
  echoedTraceparent?: string;
  traceId: string;
  callerSpanId: string;
}

describe('review r1: forwarded trace headers on an outbound call', () => {
  let result: Result;
  beforeAll(() => {
    result = runFixture<Result>('forwarding-proxy.fixture.ts');
  }, 120_000);

  // Superseded (J1): both rows located the server span by `url.path === '/up'`, which is not
  // exported; it is the server span in the caller's trace.
  it('the server span for the forwarded request is in the caller trace (control)', () => {
    const server = result.spans.find((s) => s.kind === 1 && s.parentSpanId === result.callerSpanId);
    expect(server?.traceId).toBe(result.traceId);
    expect(server?.parentSpanId).toBe(result.callerSpanId);
  });

  it('the downstream receives a traceparent minted by this process, child of its server span', () => {
    const [version, traceId, spanId] = (result.echoedTraceparent ?? '').split('-');
    expect(version).toBe('00');
    expect(traceId).toBe(result.traceId);
    expect(spanId).not.toBe(result.callerSpanId);
    const server = result.spans.find((s) => s.kind === 1 && s.parentSpanId === result.callerSpanId);
    const client = result.spans.find((s) => s.kind === 2 && s.spanId === spanId);
    expect(client).toBeDefined();
    expect(client?.parentSpanId).toBe(server?.spanId);
  });
});
