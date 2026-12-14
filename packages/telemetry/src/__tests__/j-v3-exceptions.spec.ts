import { SpanStatusCode } from '@opentelemetry/api';
import {
  defineAppError,
  everything,
  exportOne,
  exportSpans,
  LEAK_SHAPES,
  markerOf,
  mulberry32,
  randString,
} from './support/j-v3';
import type { ReadableSpan } from '@opentelemetry/sdk-trace';

// Lane j restart v3 (specs/j-v3.md), J2 and J3 at the exporter.
//
// J2: `status.message` is never exported (set to empty, the status code is kept).
//     `exception.message` and `exception.type` are exported only when the error is an AppError
//     subclass: the message is the class's one static text (J4), the type is the class name,
//     checked against the registered AppError class list. Otherwise both are dropped.
// J3: `exception.stacktrace` is rebuilt from the parsed frames only, through one frame grammar;
//     the first line (the message header, which spans as many lines as the message has) is
//     never copied, whatever its shape (RV2-6).
//
// AppError classes are built over an `any` base (support/j-v3.ts) so these rows compile before
// and after the J4 constructor change.
//
// Mutations for the reviewer:
//   J2  keep status.message (scrubbed)                           -> 'J2 status'
//   J2  keep exception.type unchecked                            -> 'J2 exception.type', 'J2 REFUSE'
//   J2  keep exception.message when it is any registered text    -> 'J2 type/message pairing'
//   J3  scan every line of error.stack for frames (as 7dc4506)   -> 'J3' rows and the property

const FRAME = /^[^\s()?#=@]+:\d+:\d+$/;

const exceptionEvent = (span: ReadableSpan) => span.events.find((e) => e.name === 'exception');

describe('J2 status: the status message is never exported, the code is kept', () => {
  it.each([
    ['a plain text', 'handler failed'],
    ['a multipart field name (RV2-1)', 'unsupported multipart field: RVJ2_STATUS_FIELD'],
    ['an empty string', ''],
  ])('ERROR status with %s exports an empty message and code ERROR', async (_label, message) => {
    const span = await exportOne((t) => {
      const s = t.startSpan('op');
      s.setStatus({ code: SpanStatusCode.ERROR, message });
      s.end();
    });
    expect(span.status.code).toBe(SpanStatusCode.ERROR);
    expect(span.status.message ?? '').toBe('');
  });

  it('an OK / unset status keeps its code', async () => {
    const ok = await exportOne((t) => {
      const s = t.startSpan('op');
      s.setStatus({ code: SpanStatusCode.OK });
      s.end();
    });
    expect(ok.status.code).toBe(SpanStatusCode.OK);
    expect(ok.status.message ?? '').toBe('');
  });

  it('the status message of a failed handler span built the way instrumentation-nestjs-core builds it (RV2-1)', async () => {
    const err = new Error('unsupported multipart field: RVJ2_STATUS_FIELD2');
    const span = await exportOne((t) => {
      const s = t.startSpan('FilesController.put');
      s.recordException(err);
      s.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
      s.end();
    });
    expect(everything(span)).not.toContain('RVJ2_STATUS_FIELD2');
  });
});

describe('J2 exception.type / exception.message: only for an AppError subclass', () => {
  it('an AppError subclass exports its static text and its class name', async () => {
    const C = defineAppError('FixedSpanErr', 'j2 fixed span text', 'J2_FIXED');
    const className = C.name; // JR2: registered at definition; no earlier instance is built
    const span = await exportOne((t) => {
      const s = t.startSpan('op');
      s.recordException(new C());
      s.end();
    });
    const ev = exceptionEvent(span);
    expect(ev?.attributes?.['exception.message']).toBe('j2 fixed span text');
    // sdk-trace sets exception.type = String(error.code) when the error has a code: here
    // 'J2_FIXED'. The exported type is the registered class NAME (J2), not the code.
    expect(ev?.attributes?.['exception.type']).toBe(className);
  });

  it('a plain Error exports neither', async () => {
    const span = await exportOne((t) => {
      const s = t.startSpan('op');
      s.recordException(new Error('j2 plain text RVJ3_PLAIN'));
      s.end();
    });
    const ev = exceptionEvent(span);
    expect(ev?.attributes?.['exception.message']).toBeUndefined();
    expect(ev?.attributes?.['exception.type']).toBeUndefined();
    expect(everything(span)).not.toContain('RVJ3_PLAIN');
  });

  it('an AppError whose instance message / name were changed later still exports the class text and name', async () => {
    const C = defineAppError('MutatedErr', 'j2 mutated static text', 'J2_MUT');
    const className = C.name;
    const e = new C();
    e.message = 'j2 instance text RVJ3_INST';
    e.name = 'login failed for user RVJ3_INSTNAME';
    const span = await exportOne((t) => {
      const s = t.startSpan('op');
      s.recordException(e);
      s.end();
    });
    expect(everything(span)).not.toContain('RVJ3_INST');
    const ev = exceptionEvent(span);
    expect(ev?.attributes?.['exception.type'] ?? className).toBe(className);
    expect(ev?.attributes?.['exception.message'] ?? 'j2 mutated static text').toBe(
      'j2 mutated static text',
    );
  });

  // type / message pairing: the exporter sees attributes, so a plain Error that borrows a
  // registered class name (or a registered text) must not get the other half through.
  it('J2 type/message pairing: a plain Error named like a registered class, with another message, exports neither', async () => {
    const C = defineAppError('PairedErr', 'j2 paired static text', 'J2_PAIR');
    const className = C.name;
    const borrowed = new Error('j2 borrowed text RVJ3_BORROW');
    borrowed.name = className;
    const span = await exportOne((t) => {
      const s = t.startSpan('op');
      s.recordException(borrowed);
      s.end();
    });
    const ev = exceptionEvent(span);
    expect(everything(span)).not.toContain('RVJ3_BORROW');
    expect(ev?.attributes?.['exception.message']).toBeUndefined();
    expect(ev?.attributes?.['exception.type']).toBeUndefined();
  });

  it('J2 type/message pairing: a plain Error with a registered text but a free name exports neither', async () => {
    defineAppError('TextOnlyErr', 'j2 text only static', 'J2_TXT');
    const borrowed = new Error('j2 text only static');
    borrowed.name = 'login failed for user RVJ3_TXTNAME';
    const span = await exportOne((t) => {
      const s = t.startSpan('op');
      s.recordException(borrowed);
      s.end();
    });
    expect(everything(span)).not.toContain('RVJ3_TXTNAME');
    expect(exceptionEvent(span)?.attributes?.['exception.type']).toBeUndefined();
  });

  it('a forged exception event added by hand (not recordException) is judged the same', async () => {
    const C = defineAppError('ForgedErr', 'j2 forged static text', 'J2_FORGE');
    const className = C.name;
    const span = await exportOne((t) => {
      const s = t.startSpan('op');
      s.addEvent('exception', {
        'exception.type': className,
        'exception.message': 'j2 forged RVJ3_FORGED',
      });
      s.end();
    });
    expect(everything(span)).not.toContain('RVJ3_FORGED');
  });
});

describe('J2 REFUSE: every leak shape as an error message, name and code', () => {
  it.each(LEAK_SHAPES)('%s', async (_name, text) => {
    const message = new Error(text);
    const named = new Error('x');
    named.name = text;
    const coded = Object.assign(new Error('x'), { code: text });
    const span = await exportOne((t) => {
      const s = t.startSpan('op');
      s.recordException(message);
      s.recordException(named);
      s.recordException(coded);
      s.setStatus({ code: SpanStatusCode.ERROR, message: text });
      s.end();
    });
    expect(everything(span)).not.toContain(markerOf(text));
    for (const ev of span.events.filter((e) => e.name === 'exception')) {
      expect(ev.attributes?.['exception.message']).toBeUndefined();
      expect(ev.attributes?.['exception.type']).toBeUndefined();
    }
  });
});

// ------------------------------------------------------------------------------------- J3
const CRAFTED_MESSAGES: ReadonlyArray<readonly [string, string]> = [
  ['frame line after one header line (RV2-6)', 'bad upstream reply:\n    at RVJ3_F1:1:1'],
  ['two frame-shaped lines', 'a\n    at RVJ3_F2:1:1\n    at RVJ3_F3:2:2'],
  ['frame with a function name and parentheses', 'a\n    at handler (RVJ3_F4:3:3)'],
  ['CRLF line ends', 'a\r\n    at RVJ3_F5:4:4\r\n    at RVJ3_F6:5:5'],
  ['an empty line between', 'a\n\n    at RVJ3_F7:6:6'],
  ['message that is itself a frame', '    at RVJ3_F8:7:7'],
  ['message starting with "at "', 'at RVJ3_F9:8:8'],
  ['message of only newlines then a frame', '\n\n\n    at RVJ3_F10:9:9'],
  ['native-looking line', 'a\n    at new Foo (native)\n    at RVJ3_F11:10:10'],
];

function stackLines(span: ReadableSpan): string[] | undefined {
  const stack = exceptionEvent(span)?.attributes?.['exception.stacktrace'];
  return typeof stack === 'string' ? stack.split('\n') : undefined;
}

describe('J3: exception.stacktrace is frames only; the header is never copied', () => {
  // Superseded (ruling W1): "a plain Error exports a stacktrace" pinned frames for every error.
  // Frames are exported ONLY for an AppError subclass (its stack is restamped from fixed text); no
  // text rule can tell a message line from a frame, so every other error exports none.
  it('control: an AppError subclass exports a stacktrace and every line is file:line:col', async () => {
    const C = defineAppError('FramesErr', 'j3 control static text', 'J3_CTRL');
    const span = await exportOne((t) => {
      const s = t.startSpan('op');
      s.recordException(new C());
      s.end();
    });
    const lines = stackLines(span);
    expect(lines).toBeDefined();
    expect((lines ?? []).length).toBeGreaterThan(0);
    for (const line of lines ?? []) expect(line).toMatch(FRAME);
    expect((lines ?? []).join('\n')).not.toContain('j3 control static text');
  });

  it('W1: a plain Error exports no stacktrace', async () => {
    const span = await exportOne((t) => {
      const s = t.startSpan('op');
      s.recordException(new Error('j3 plain no stack'));
      s.end();
    });
    expect(exceptionEvent(span)).toBeDefined();
    expect(exceptionEvent(span)?.attributes?.['exception.stacktrace']).toBeUndefined();
    expect(everything(span)).not.toContain('j3 plain no stack');
  });

  // Finding 6 of the review, deliberate (W1): an error that carries a `code` (a Node system error,
  // an axios error) loses its stacktrace too; PII safety wins over the functional loss.
  it.each([
    ['a string code', { code: 'ECONNREFUSED' }],
    ['a numeric code', { code: 42 }],
    ['a code text', { code: 'upstream rejected api key RVJ3_CODESTACK' }],
  ])('W1: an error with %s exports no stacktrace', async (_label, extra) => {
    const err = Object.assign(new Error('j3 coded'), extra);
    const span = await exportOne((t) => {
      const s = t.startSpan('op');
      s.recordException(err);
      s.end();
    });
    expect(exceptionEvent(span)?.attributes?.['exception.stacktrace']).toBeUndefined();
    expect(everything(span)).not.toContain('RVJ3_CODESTACK');
  });

  it.each(CRAFTED_MESSAGES)('a message with %s', async (_label, message) => {
    const span = await exportOne((t) => {
      const s = t.startSpan('op');
      s.recordException(new Error(message));
      s.end();
    });
    expect(everything(span)).not.toMatch(/RVJ3_F\d+/);
    for (const line of stackLines(span) ?? []) expect(line).toMatch(FRAME);
  });

  it.each(CRAFTED_MESSAGES)('an error NAME with %s', async (_label, header) => {
    const err = new Error('x');
    err.name = header;
    const span = await exportOne((t) => {
      const s = t.startSpan('op');
      s.recordException(err);
      s.end();
    });
    expect(everything(span)).not.toMatch(/RVJ3_F\d+/);
    for (const line of stackLines(span) ?? []) expect(line).toMatch(FRAME);
  });

  it.each(LEAK_SHAPES)('REFUSE as a multi-line message: %s', async (_name, text) => {
    const span = await exportOne((t) => {
      const s = t.startSpan('op');
      s.recordException(new Error(`${text}\n    at ${markerOf(text)}:1:1`));
      s.end();
    });
    expect(everything(span)).not.toContain(markerOf(text));
    for (const line of stackLines(span) ?? []) expect(line).toMatch(FRAME);
  });

  it('a stack with no frames, or not a string, exports no stacktrace text', async () => {
    const headerOnly = new Error('j3 header only RVJ3_HDR');
    headerOnly.stack = 'Error: j3 header only RVJ3_HDR';
    const notString = new Error('x');
    (notString as unknown as { stack: unknown }).stack = { toString: () => 'RVJ3_OBJ' };
    const span = await exportOne((t) => {
      const s = t.startSpan('op');
      s.recordException(headerOnly);
      s.recordException(notString);
      s.end();
    });
    expect(everything(span)).not.toMatch(/RVJ3_HDR|RVJ3_OBJ/);
  });

  it('J3 property: random messages and names never put a header line into the stacktrace (5000 samples)', async () => {
    const rng = mulberry32(0x5eed20);
    const violations: string[] = [];
    let total = 0;
    for (let batch = 0; batch < 20; batch++) {
      const spans = await exportSpans((t) => {
        for (let i = 0; i < 250; i++) {
          const id = batch * 250 + i;
          const lines: string[] = [];
          const n = 1 + Math.floor(rng() * 4);
          for (let j = 0; j < n; j++) {
            const r = rng();
            if (r < 0.4)
              lines.push(
                `${' '.repeat(Math.floor(rng() * 6))}at RVJ3S${id}x${j}:${j + 1}:${j + 1}`,
              );
            else if (r < 0.6) lines.push(`    at fn${j} (RVJ3S${id}y${j}:${j + 1}:2)`);
            else lines.push(`${randString(rng, 30)} RVJ3S${id}z${j}`);
          }
          const sep = rng() < 0.3 ? '\r\n' : rng() < 0.2 ? ' ' : '\n';
          const err = new Error(rng() < 0.5 ? lines.join(sep) : 'x');
          if (rng() < 0.5) err.name = lines.join(sep);
          const s = t.startSpan(`s${id}`);
          s.recordException(err);
          s.end();
        }
      });
      total += spans.length;
      for (const span of spans) {
        if (/RVJ3S\d+/.test(everything(span))) violations.push(span.name);
        for (const line of stackLines(span) ?? [])
          if (!FRAME.test(line)) violations.push(`${span.name}: ${line}`);
      }
    }
    expect(total).toBeGreaterThanOrEqual(5000);
    expect(violations.slice(0, 10)).toEqual([]);
  }, 120_000);
});
