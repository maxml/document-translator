import { createRequire } from 'node:module';
import type { ReadableSpan } from '@opentelemetry/sdk-trace';
import { defineAppError, exportSpans } from './support/j-v3';

// Review lane j restart v3, round 2 (rv/j-telemetry-v3-r2.md), RV3R2-1 on the span wire: the U2
// residual (a message shortened after the stack was formatted, on a shallow stack) puts a
// message-shaped `at /x:1:1` line on `exception.stacktrace` in the OTLP body. Read through the
// serializer the production OTLP/HTTP exporter uses.

const fromExporter = createRequire(require.resolve('@opentelemetry/exporter-trace-otlp-http'));
const { JsonTraceSerializer } = fromExporter('@opentelemetry/otlp-transformer') as {
  JsonTraceSerializer: { serializeRequest(spans: ReadableSpan[]): Uint8Array | undefined };
};
const wireText = (spans: ReadableSpan[]): string =>
  Buffer.from(JsonTraceSerializer.serializeRequest(spans) ?? new Uint8Array()).toString('utf8');

const MARK = '/rvj3r2/SECRETWIRE_tok';

const viaTimer = (): Promise<Error> =>
  new Promise((resolve) => {
    setTimeout(() => {
      const err = new Error(`first line\n    at ${MARK}:1:1`);
      void err.stack;
      err.message = 'first line';
      resolve(err);
    }, 0);
  });

describe('RV3R2-1 U2 on the wire: no message line on exception.stacktrace', () => {
  // Superseded (ruling W1): the control used a plain Error and expected real frames on the wire.
  // Frames are exported only for an AppError subclass, so the control is an AppError raised on a
  // shallow (timer) stack; a plain error exports none (j-v3-exceptions.spec.ts).
  it('the reader is real: an AppError on a shallow stack exports its real frames', async () => {
    const C = defineAppError('WireErr', 'rvj3r2 wire static text', 'RVJ3R2_WIRE');
    const err = await new Promise<Error>((r) => setTimeout(() => r(new C()), 0));
    const spans = await exportSpans((tracer) => {
      const span = tracer.startSpan('op');
      span.recordException(err);
      span.end();
    });
    expect(wireText(spans)).toContain('exception.stacktrace');
  });

  it('a shortened message on a timer stack puts nothing of its old lines on the body', async () => {
    const err = await viaTimer();
    const spans = await exportSpans((tracer) => {
      const span = tracer.startSpan('op');
      span.recordException(err);
      span.end();
    });
    expect(wireText(spans)).not.toContain(MARK);
  });
});
