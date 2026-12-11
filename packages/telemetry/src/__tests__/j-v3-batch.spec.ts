import { ExportResultCode } from '@opentelemetry/core';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
  type ReadableSpan,
} from '@opentelemetry/sdk-trace';
import { RedactingSpanExporter } from '../index';
import './support/register-names';

// Ruling W4 (specs/j-v3.md, finding 5 of the v3 round-2 review): a span context that fails its
// grammar (`cleanContext` throws) drops THAT span, not the whole batch. The failure used to be
// caught around the whole `spans.map`, so one span with a bad id (a hand-made span, a buggy
// instrumentation) silently stopped every span of the batch from being exported. The dropped span
// is counted in `redacted.count` of the batch or logged by a fixed message; the rest of the batch is
// exported and the result is a success.
//
// Mutation for the reviewer: wrap the whole `spans.map` in one try/catch again -> every row red.

function finishedSpans(count: number): ReadableSpan[] {
  const sink = new InMemorySpanExporter();
  const provider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter: sink })],
  });
  const tracer = provider.getTracer('w4');
  const linked = tracer.startSpan('linked');
  linked.end();
  for (let i = 0; i < count; i++) {
    tracer
      .startSpan('op', {
        attributes: { 'http.request.method': 'GET', 'http.response.status_code': 200 },
        links: [{ context: linked.spanContext() }],
      })
      .end();
  }
  const spans = sink.getFinishedSpans().filter((s) => s.name === 'op');
  void provider.shutdown();
  return spans;
}

const BAD = { traceId: 'not-a-trace-id RVJ3_W4', spanId: 'zz', traceFlags: 1 };

async function exportBatch(spans: ReadableSpan[]): Promise<{
  code: ExportResultCode;
  exported: ReadableSpan[];
}> {
  const inner = new InMemorySpanExporter();
  const exporter = new RedactingSpanExporter(inner);
  const code = await new Promise<ExportResultCode>((resolve) =>
    exporter.export(spans, (result) => resolve(result.code)),
  );
  return { code, exported: inner.getFinishedSpans() };
}

const ids = (spans: ReadableSpan[]): string[] => spans.map((s) => s.spanContext().spanId);

describe('W4: one span whose context fails its grammar is dropped alone', () => {
  it('control: a batch of valid spans is exported whole', async () => {
    const spans = finishedSpans(5);
    const { code, exported } = await exportBatch(spans);
    expect(code).toBe(ExportResultCode.SUCCESS);
    expect(ids(exported)).toEqual(ids(spans));
  });

  it('its own span context is bad: only that span is missing, the result is a success', async () => {
    const spans = finishedSpans(5);
    const badId = spans[2]?.spanContext().spanId as string;
    (spans[2] as { spanContext: unknown }).spanContext = () => BAD;
    const { code, exported } = await exportBatch(spans);
    expect(code).toBe(ExportResultCode.SUCCESS);
    expect(exported).toHaveLength(4);
    expect(ids(exported)).toEqual(ids(spans).filter((_id, i) => i !== 2));
    expect(JSON.stringify(exported.map((s) => s.spanContext()))).not.toContain('RVJ3_W4');
    expect(ids(exported)).not.toContain(badId);
  });

  it('its parent context is bad: only that span is missing', async () => {
    const spans = finishedSpans(4);
    (spans[0] as { parentSpanContext: unknown }).parentSpanContext = BAD;
    const { code, exported } = await exportBatch(spans);
    expect(code).toBe(ExportResultCode.SUCCESS);
    expect(exported).toHaveLength(3);
    expect(JSON.stringify(exported)).not.toContain('RVJ3_W4');
  });

  it('one of its links has a bad context: only that span is missing', async () => {
    const spans = finishedSpans(4);
    (spans[3] as { links: unknown }).links = [{ context: BAD, attributes: {} }];
    const { code, exported } = await exportBatch(spans);
    expect(code).toBe(ExportResultCode.SUCCESS);
    expect(exported).toHaveLength(3);
    expect(JSON.stringify(exported)).not.toContain('RVJ3_W4');
  });

  it('every span bad: nothing is exported, the result is still not a thrown error', async () => {
    const spans = finishedSpans(3);
    for (const s of spans) (s as { spanContext: unknown }).spanContext = () => BAD;
    const { exported } = await exportBatch(spans);
    expect(exported).toHaveLength(0);
  });

  it('the drop is counted: redacted.count of the batch or a fixed log message names it, never the bad value', async () => {
    const spans = finishedSpans(5);
    (spans[1] as { spanContext: unknown }).spanContext = () => BAD;
    const lines: string[] = [];
    const spy = jest.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
      lines.push(String(chunk));
      return true;
    });
    let exported: ReadableSpan[];
    try {
      ({ exported } = await exportBatch(spans));
    } finally {
      spy.mockRestore();
    }
    expect(exported).toHaveLength(4);
    const counted = exported.some((s) => Number(s.attributes['redacted.count'] ?? 0) >= 1);
    const logged = lines.length > 0;
    expect(counted || logged).toBe(true);
    expect(JSON.stringify(exported) + lines.join('')).not.toContain('RVJ3_W4');
  });
});
