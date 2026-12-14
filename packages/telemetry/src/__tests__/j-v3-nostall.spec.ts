import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
  type ReadableSpan,
} from '@opentelemetry/sdk-trace';
import { RedactingSpanExporter } from '../index';
import { everything } from './support/j-v3';

// Lane j restart v3 (specs/j-v3.md), J6 (T7, no stall). A 1 MB attribute must not make the export
// stall: the export of the big span is bounded by a RATIO against a small-attribute baseline run
// in the same process (the ratio is the assertion, never the wall clock), and the 1 MB value is
// DROPPED by J1 before any scan (so it is not in the exported span at all).
//
// Decision recorded for the coder: with J1 dropping free text before any scan, the chunked scrub
// in redacting-exporter.ts (SCRUB_CHUNK, setImmediate between chunks) is no longer needed for
// attributes. Either delete it and state so in the ADR (these rows then pin J1 dropping the
// 1 MB value), or keep it; both pass these rows. What must not exist is a path that scans the
// 1 MB string.
//
// Which row pins what. On 7dc4506 the 'J6 ratio' rows are GREEN: the T6 truncation to 1024 chars
// (redaction.ts) happens before any scan, so the existing code does not stall (the RV2-10
// mutation, no chunking, also stays green for one 1 MB attribute: that is the reviewer's finding).
// They are the regression guard for J1: a coder who scans the dropped value before the table check
// and has no truncation in front of it goes red. The rows that are RED today and pin J6 are 'the
// 1 MB value is dropped'.
// Mutations for the reviewer: remove the 1024 truncation (`limit x1000` or delete it) and keep a
// scan of the value -> 'J6 ratio' rows red. Drop the table check -> 'the 1 MB value is dropped'
// rows red.

const BIG = 1024 * 1024;
const RUNS = 7;
const RATIO = 25;
const FLOOR_MS = 0.2; // a baseline under this is timer noise

function finished(build: (t: ReturnType<TracerProvider['getTracer']>) => void): ReadableSpan[] {
  const sink = new InMemorySpanExporter();
  const provider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter: sink })],
  });
  build(provider.getTracer('j6'));
  const spans = sink.getFinishedSpans();
  void provider.shutdown();
  return spans;
}

async function bestMs(spans: ReadableSpan[]): Promise<number> {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < RUNS; i++) {
    const exporter = new RedactingSpanExporter(new InMemorySpanExporter());
    const t = process.hrtime.bigint();
    await new Promise<void>((resolve) => exporter.export(spans, () => resolve()));
    best = Math.min(best, Number(process.hrtime.bigint() - t) / 1e6);
  }
  return best;
}

async function exportedOnce(spans: ReadableSpan[]): Promise<ReadableSpan[]> {
  const inner = new InMemorySpanExporter();
  const exporter = new RedactingSpanExporter(inner);
  await new Promise<void>((resolve) => exporter.export(spans, () => resolve()));
  return inner.getFinishedSpans();
}

const PAYLOADS: ReadonlyArray<readonly [string, (n: number) => string]> = [
  ['plain letters', (n) => 'a'.repeat(n)],
  ['backslashes and a quote', (n) => `"${'\\'.repeat(n - 1)}`],
  ['name=value pairs', (n) => 'token=ab&'.repeat(Math.ceil(n / 9)).slice(0, n)],
  ['percent escapes', (n) => '%25'.repeat(Math.ceil(n / 3)).slice(0, n)],
  ['spaces and equals', (n) => 'k = '.repeat(Math.ceil(n / 4)).slice(0, n)],
];

// carrier name -> builds a span with the value in that carrier
const CARRIERS: ReadonlyArray<
  readonly [string, (t: ReturnType<TracerProvider['getTracer']>, value: string) => void]
> = [
  [
    'an unlisted attribute',
    (t, v) => void t.startSpan('op', { attributes: { 'app.blob': v } }).end(),
  ],
  [
    'a listed attribute that fails its grammar',
    (t, v) => void t.startSpan('op', { attributes: { 'http.request.method': v } }).end(),
  ],
  [
    'an event attribute',
    (t, v) => {
      const s = t.startSpan('op');
      s.addEvent('evt', { 'event.blob': v });
      s.end();
    },
  ],
  [
    'an exception message',
    (t, v) => {
      const s = t.startSpan('op');
      s.recordException(new Error(v));
      s.end();
    },
  ],
  [
    'a status message',
    (t, v) => {
      const s = t.startSpan('op');
      s.setStatus({ code: 2, message: v });
      s.end();
    },
  ],
];

describe.each(CARRIERS)('J6 with 1 MB in %s', (_carrier, put) => {
  it.each(PAYLOADS)(
    'J6 ratio: %s exports within a fixed ratio of a 1 KB baseline',
    async (_p, make) => {
      const small = finished((t) => put(t, make(1024)));
      const big = finished((t) => put(t, make(BIG)));
      await bestMs(small); // warm up
      const base = await bestMs(small);
      const large = await bestMs(big);
      expect(large).toBeLessThanOrEqual(RATIO * Math.max(base, FLOOR_MS));
    },
    60_000,
  );

  it('J6 the 1 MB value is dropped: none of it is in the exported span', async () => {
    const value = `RVJ3_BIG${'x'.repeat(BIG)}`;
    const big = finished((t) => put(t, value));
    const [out] = await exportedOnce(big);
    expect(out).toBeDefined();
    // booleans, so a failing run does not print a 1 MB string
    const text = everything(out as ReadableSpan);
    expect(text.includes('RVJ3_BIG')).toBe(false);
    expect(text.length).toBeLessThan(50_000);
  }, 60_000);
});

describe('J6 a batch of 512 spans (the batch size of the processor)', () => {
  it('512 spans of 64 KB attributes export within a fixed ratio of 512 spans of 64 bytes', async () => {
    const make = (n: number): ReadableSpan[] =>
      finished((t) => {
        for (let i = 0; i < 512; i++) {
          t.startSpan('op', {
            attributes: { 'app.blob': 'z'.repeat(n), 'http.request.method': 'GET' },
          }).end();
        }
      });
    const small = make(64);
    const big = make(64 * 1024);
    await bestMs(small);
    const base = await bestMs(small);
    const large = await bestMs(big);
    expect(large).toBeLessThanOrEqual(RATIO * Math.max(base, FLOOR_MS * 4));
  }, 120_000);
});
