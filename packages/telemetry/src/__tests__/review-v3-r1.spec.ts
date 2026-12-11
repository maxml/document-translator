/* eslint-disable @typescript-eslint/no-explicit-any */
import { createRequire } from 'node:module';
import { trace, type Link } from '@opentelemetry/api';
import type { ReadableSpan } from '@opentelemetry/sdk-trace';
import { extractTraceContext } from '../propagation';
import { EXPORT_ATTRIBUTES } from '../export-attributes';
import { exportSpans } from './support/j-v3';

// Review lane j restart v3, round 1 (rv/j-telemetry-v3-r1.md). Every row reads what the
// RedactingSpanExporter hands the OTLP exporter, and the rows marked "wire" read the OTLP request
// the transformer builds from it (the JSON body the collector receives).
//
// RV3-1 (J1 class "pass-through by default", in a span FIELD): the W3C `tracestate` of an
//   incoming request (or a job's `_trace` carrier) is the span context's traceState. The exporter
//   copies `spanContext` and `link.context` unchanged, and the OTLP transformer writes
//   `traceState` for the span and each link. It is free text chosen by the caller.
// RV3-2 (J3): the stack header is cut by the line count of `exception.message` only. A header has
//   the lines of String(error) = `${name}: ${message}`; a name with a line break, or a message
//   changed after the stack was formatted, leaves header lines that are read as frames.
// RV3-3 (J1 "no free-text grammar"): `service.version` takes a 31-character alphanumeric
//   pre-release tag, so an access-key id fits; the README/ADR grammar says "digits only".

const SECRET_TS = 'rvj3tsSecretValue';
const TRACEPARENT = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01';

// The serializer the production OTLP/HTTP trace exporter uses (JSON), resolved through it.
const fromExporter = createRequire(require.resolve('@opentelemetry/exporter-trace-otlp-http'));
const { JsonTraceSerializer } = fromExporter('@opentelemetry/otlp-transformer') as {
  JsonTraceSerializer: { serializeRequest(spans: ReadableSpan[]): Uint8Array | undefined };
};

function wireText(spans: ReadableSpan[]): string {
  return Buffer.from(JsonTraceSerializer.serializeRequest(spans) ?? new Uint8Array()).toString(
    'utf8',
  );
}

describe('RV3-1 tracestate: caller text in the span context reaches the OTLP body', () => {
  it('the wire reader is real: it sees the span name, the parent trace id and the status', async () => {
    const parent = extractTraceContext({ traceparent: TRACEPARENT });
    const spans = await exportSpans((tracer) => {
      tracer.startSpan('op', {}, parent).end();
    });
    const wire = wireText(spans);
    expect(wire).toContain('"name":"op"');
    expect(wire).toContain('0af7651916cd43dd8448eb211c80319c');
  });

  it('a span parented by an incoming carrier with a tracestate exports no tracestate text', async () => {
    const parent = extractTraceContext({
      traceparent: TRACEPARENT,
      tracestate: `rvj3=${SECRET_TS}`,
    });
    const spans = await exportSpans((tracer) => {
      tracer.startSpan('op', {}, parent).end();
    });
    expect(spans.length).toBe(1);
    expect(spans[0]!.spanContext().traceState?.serialize() ?? '').not.toContain(SECRET_TS);
    expect(wireText(spans)).not.toContain(SECRET_TS);
  });

  it('a link whose context carries a tracestate exports no tracestate text', async () => {
    const linked = trace.getSpanContext(
      extractTraceContext({ traceparent: TRACEPARENT, tracestate: `rvj3=${SECRET_TS}` }),
    );
    const spans = await exportSpans((tracer) => {
      tracer.startSpan('op', { links: [{ context: linked } as Link] }).end();
    });
    expect(wireText(spans)).not.toContain(SECRET_TS);
  });
});

describe('RV3-2 J3: the header is String(error), not the message lines', () => {
  const MARK_NAME = 'RVJ3NAMEFRAME_secret';
  const MARK_MUT = 'RVJ3MUTFRAME_secret';

  it('an error whose name spans lines puts none of its lines on the stacktrace', async () => {
    class NameErr extends Error {}
    NameErr.prototype.name = `am\n    at ${MARK_NAME}:1:1\nB`;
    const err = new NameErr('m');
    const spans = await exportSpans((tracer) => {
      const span = tracer.startSpan('op');
      span.recordException(err);
      span.end();
    });
    expect(wireText(spans)).not.toContain(MARK_NAME);
  });

  it('a message shortened after the stack was formatted puts none of the old lines on the stacktrace', async () => {
    const err = new Error(`first line\n    at ${MARK_MUT}:1:1`);
    void err.stack; // formatted here (a logger, a framework or a wrapper read it)
    err.message = 'first line';
    const spans = await exportSpans((tracer) => {
      const span = tracer.startSpan('op');
      span.recordException(err);
      span.end();
    });
    expect(wireText(spans)).not.toContain(MARK_MUT);
  });
});

describe('RV3-3 J1: service.version has no free-text part', () => {
  it.each([
    '1.2.3-AKIAIOSFODNN7EXAMPLE',
    '0.0.0-hunter2password',
    '1.0.0-ghpAbCdEfGhIjKlMnOpQrStUvWx',
  ])('%s is refused', (value) => {
    expect(EXPORT_ATTRIBUTES['service.version']!.test(value)).toBe(false);
  });
});
