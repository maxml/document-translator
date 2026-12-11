import { context, propagation, trace, metrics, type Attributes } from '@opentelemetry/api';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
  type ReadableSpan,
} from '@opentelemetry/sdk-trace';
import { RedactingSpanExporter, startTracing } from '../index';
import './support/register-names'; // S8: the fixed span and event names these rows use

// AC2 span rows (lane j): each carrier of spec section 3 read from the exported
// span after the redacting wrapper. Pinned API: `RedactingSpanExporter`
// (constructor takes the inner SpanExporter) and startTracing(env, { serviceName,
// exporter, flushDelayMs }) which wraps an injected exporter itself.

function setup() {
  const inner = new InMemorySpanExporter();
  const provider = new TracerProvider({
    resource: resourceFromAttributes({
      'service.name': 'test-service',
      'service.api_token': 'LEAK_RES_TOKEN',
      'deployment.region': 'eu-visible',
    }),
    spanProcessors: [new SimpleSpanProcessor({ exporter: new RedactingSpanExporter(inner) })],
  });
  return { inner, provider, tracer: provider.getTracer('span-redaction') };
}

async function exportedOne(fn: (t: ReturnType<typeof setup>['tracer']) => void) {
  const env = setup();
  fn(env.tracer);
  await env.provider.forceFlush();
  const spans = env.inner.getFinishedSpans();
  await env.provider.shutdown();
  return spans;
}

const SENSITIVE_ATTRS: Array<[string, string]> = [
  ['http.request.header.authorization', 'LEAK_JA1'],
  ['http.request.header.Authorization', 'LEAK_A2'],
  ['http.request.header.cookie', 'LEAK_A3'],
  ['http.response.header.set-cookie', 'LEAK_A4'],
  ['http.request.header.x-api-key', 'LEAK_A5'],
  ['user.password', 'LEAK_A6'],
  ['user.email', 'LEAK_A7'],
  ['user.phone_number', 'LEAK_A8'],
  ['auth.accessToken', 'LEAK_A9'],
  ['http.request.header.x-csrf-token', 'LEAK_A10'],
  ['db.dbPassword', 'LEAK_A11'],
  ['api_key', 'LEAK_A12'],
];

describe('redacting span exporter (AC2, span half)', () => {
  // Superseded (J1, specs/j-v3.md): `attributes[key] === '[redacted]'` pinned the deny-list
  // shape (key kept, value masked). An attribute outside EXPORT_ATTRIBUTES is DROPPED: absent.
  it.each(SENSITIVE_ATTRS)(
    'attribute %s is not exported (dropped, not masked)',
    async (key, value) => {
      const [span] = await exportedOne((t) => {
        const s = t.startSpan('op');
        s.setAttribute(key, value);
        s.end();
      });
      expect(JSON.stringify(span?.attributes)).not.toContain(value);
      expect(Object.keys(span?.attributes ?? {})).not.toContain(key);
    },
  );

  it('redacts event, link and resource attributes', async () => {
    const [span] = await exportedOne((t) => {
      const linked = t.startSpan('linked');
      linked.end();
      const s = t.startSpan('op', {
        links: [{ context: linked.spanContext(), attributes: { 'link.token': 'LEAK_LINK' } }],
      });
      s.addEvent('evt', { 'event.password': 'LEAK_EVENT' });
      s.end();
    }).then((all) => all.filter((x) => x.name === 'op'));
    // Superseded (J1): the `[redacted]` rows and the `deployment.region: eu-visible` pass-through
    // pinned deny-list behaviour; an event, link or resource attribute outside the table is absent.
    expect(Object.keys(span?.events[0]?.attributes ?? {})).not.toContain('event.password');
    expect(Object.keys(span?.links[0]?.attributes ?? {})).not.toContain('link.token');
    expect(Object.keys(span?.resource.attributes ?? {})).not.toContain('service.api_token');
    expect(Object.keys(span?.resource.attributes ?? {})).not.toContain('deployment.region');
    expect(span?.resource.attributes['service.name']).toBe('test-service');
    expect(JSON.stringify(span?.resource.attributes)).not.toContain('LEAK_RES_TOKEN');
  });

  // Superseded (T1, specs/j-v2.md): rows for `url.full`, `http.url`, `http.target` and
  // `url.query` pinned the masked-query text (`[redacted]` inside, `ok=1` kept). Those four
  // are replaced by the route template / the SET of names: see allowlist-t1-t2-spans.spec.ts
  // and allowlist-t1-exporter.spec.ts, which keep their secret inputs as must-not-appear
  // cases. The custom-key row stays: T6 keeps the scrub for any other attribute.
  // Superseded (J1): `app.target` masked as `/y?csrfToken=[redacted]` pinned the T6 scrub of a
  // custom attribute; a custom attribute is not in the table, so it is dropped whole.
  it('drops a custom attribute (non-sensitive key) that carries a query', async () => {
    const [span] = await exportedOne((t) => {
      const s = t.startSpan('op');
      s.setAttribute('app.target', '/y?csrfToken=LEAK_U5');
      s.end();
    });
    expect(JSON.stringify(span?.attributes)).not.toMatch(/LEAK_U\d/);
    expect(Object.keys(span?.attributes ?? {})).not.toContain('app.target');
  });

  it('masks a query in the span name and in the status message', async () => {
    const [span] = await exportedOne((t) => {
      const s = t.startSpan('GET /x?token=LEAK_NAME');
      s.setStatus({ code: 2, message: 'failed for /x?password=LEAK_STATUS' });
      s.end();
    });
    expect(span?.name).not.toContain('LEAK_NAME');
    // J2: the status message is empty (never exported); the text of it must not appear.
    expect(String(span?.status.message ?? '')).not.toContain('LEAK_STATUS');
  });

  // Superseded (J1): the RESTRAINT row pinned `attributes toEqual attrs`, i.e. pass-through of
  // `http.route` (not in the registered route table here) and of every look-alike `app.*` key.
  // Now: the table keys method and status are kept as they are, every `app.*` key is dropped.
  it('restraint: method and status code are kept; look-alike app.* keys are not in the table', async () => {
    const attrs: Attributes = {
      'http.request.method': 'GET',
      'http.response.status_code': 200,
      'app.tokenCount': 7,
      'app.author': 'bob',
      'app.passwordless': true,
      'app.maxTokens': 9,
    };
    const [span] = await exportedOne((t) => {
      const s = t.startSpan('op', { attributes: attrs });
      s.end();
    });
    expect(span?.attributes['http.request.method']).toBe('GET');
    expect(span?.attributes['http.response.status_code']).toBe(200);
    expect(Object.keys(span?.attributes ?? {}).filter((k) => k.startsWith('app.'))).toEqual([]);
  });

  it('copies: the live SDK span keeps its original value, only the exported copy is scrubbed', async () => {
    let live: ReturnType<ReturnType<typeof setup>['tracer']['startSpan']> | undefined;
    const [exported] = await exportedOne((t) => {
      live = t.startSpan('op');
      live.setAttribute('http.request.header.authorization', 'LEAK_LIVE');
      live.end();
    });
    // Superseded (J1): `toBe('[redacted]')` -> the key is absent from the exported copy.
    expect(Object.keys(exported?.attributes ?? {})).not.toContain(
      'http.request.header.authorization',
    );
    expect((live as unknown as ReadableSpan).attributes['http.request.header.authorization']).toBe(
      'LEAK_LIVE',
    );
  });

  it('forwards shutdown and forceFlush to the inner exporter', async () => {
    const inner = new InMemorySpanExporter();
    const flush = jest.spyOn(inner, 'forceFlush');
    const shutdown = jest.spyOn(inner, 'shutdown');
    const wrapper = new RedactingSpanExporter(inner);
    await wrapper.forceFlush?.();
    // Exactly one inner flush from the wrapper's own forceFlush, counted before shutdown
    // (InMemorySpanExporter.shutdown() calls forceFlush itself).
    expect(flush).toHaveBeenCalledTimes(1);
    expect(shutdown).not.toHaveBeenCalled();
    await wrapper.shutdown();
    expect(shutdown).toHaveBeenCalledTimes(1);
  });
});

describe('startTracing never hands out an unwrapped exporter (AC4 mutation 3)', () => {
  afterEach(() => {
    trace.disable();
    propagation.disable();
    context.disable();
    metrics.disable();
  });

  it('an exporter injected into startTracing only ever sees scrubbed spans', async () => {
    const inner = new InMemorySpanExporter();
    const handle = startTracing(
      {
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9',
      } as NodeJS.ProcessEnv,
      { serviceName: 'test-service', exporter: inner, flushDelayMs: 10 } as never,
    );
    expect(handle).not.toBeNull();
    try {
      const s = trace.getTracer('prod').startSpan('op');
      s.setAttribute('http.request.header.authorization', 'LEAK_PROD');
      s.setAttribute('app.target', '/p?token=LEAK_PROD_Q');
      s.end();
      await handle?.tracerProvider.forceFlush();
      const [span] = inner.getFinishedSpans();
      expect(span).toBeDefined();
      expect(JSON.stringify(span?.attributes)).not.toContain('LEAK_PROD');
      // Superseded (J1): was `toBe('[redacted]')`; the attribute is dropped.
      expect(Object.keys(span?.attributes ?? {})).not.toContain(
        'http.request.header.authorization',
      );
    } finally {
      await handle?.tracerProvider.forceFlush();
      await handle?.shutdown();
    }
  }, 30_000);
});
