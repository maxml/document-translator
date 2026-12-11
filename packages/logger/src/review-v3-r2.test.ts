import { AppError, serializeError, stackFrames } from './index';

// Review lane j restart v3, round 2 (rv/j-telemetry-v3-r2.md), RV3R2-1: the U2 residual at the
// choke point `stackFrames` (log line, api reporter and span exporter all call it).
//
// U2: a stack is used only when it starts with String(error); after that header only frame-grammar
// lines are kept. A message SHORTENED after the stack was formatted still passes the prefix test
// (the new String(error) is a prefix of the old header), so the old message lines sit after the
// cut. The code then relies on two heuristics: a frame location holds a path separator, and "more
// than Error.stackTraceLimit lines after the header" means a longer header. A message-shaped
// `    at /x:1:1` line has a path separator; and the line-count test only fires when the stack
// already holds stackTraceLimit frames. A shallow stack (a timer, an event or a microtask callback:
// three or four frames) or a raised limit (`Error.stackTraceLimit = Infinity`, common in dev and
// in APM agents) leaves room, and the planted line is written as a frame.

const MARK = '/rvj3r2/SECRETFRAME_tok';

const PROBE_TEXT = 'rvj3 r2 probe static text';
class ProbeError extends AppError {
  static override readonly message = PROBE_TEXT;
  static {
    AppError.register(this);
  }
  readonly code = 'RVJ3_SECOND_PROBE';
}

function shortened(err: Error): Error {
  void err.stack; // formatted here (a logger, a framework, an APM hook read it)
  err.message = 'first line';
  return err;
}

const viaTimer = (): Promise<Error> =>
  new Promise((resolve) => {
    setTimeout(() => resolve(shortened(new Error(`first line\n    at ${MARK}:1:1`))), 0);
  });

describe('RV3R2-1 U2: a message line after a shortened header is never a frame', () => {
  // Superseded (ruling W1, review v3r3): the probe expected real frames from a PLAIN Error through
  // stackFrames. Frames are produced only for an AppError stack now: the probe reads them through
  // an AppError raised on the same shallow (timer) stack, and asserts a plain Error yields none.
  // Under W1 the two guard pins below assert `undefined` for plain Errors, which the W1 gate gives
  // first: they now pin the W1 gate (no frames for a plain Error), not the prefix / line-count
  // guards, which only see AppError stacks (header restamped from fixed text) and stay as depth.
  it('the probe is real: a timer stack is shallow and holds the planted line; an AppError there keeps frames, a plain Error none', async () => {
    const err = await viaTimer();
    const lines = (err.stack ?? '').split('\n');
    expect(lines.length - 2).toBeLessThan(Error.stackTraceLimit);
    expect(err.stack).toContain(MARK);
    const app = await new Promise<ProbeError>((r) => setTimeout(() => r(new ProbeError()), 0));
    expect(stackFrames(app.stack, PROBE_TEXT, app.name)).toMatch(/[/\\][^\n]*:\d+:\d+/);
    expect(stackFrames(new Error('x').stack, 'x')).toBeUndefined();
  });

  // Pin for the line-count guard on its own (errors.ts `restLines.length - 1 > stackTraceLimit`):
  // green on 1c671dd, red when that line is removed (every author row stays green then: 569 + 450).
  it('deep stack, default limit: the line-count guard drops the stack with the planted line', () => {
    const deep = (n: number): Error =>
      n === 0 ? shortened(new Error(`first line\n    at ${MARK}:1:1`)) : deep(n - 1);
    const err = deep(Error.stackTraceLimit + 2);
    expect((err.stack ?? '').split('\n').length - 1).toBeGreaterThan(Error.stackTraceLimit);
    expect(stackFrames(err.stack, err.message, err.name)).toBeUndefined();
  });

  // Pin for U2's prefix test on its own (errors.ts `!stack.startsWith(header)`): a message REPLACED
  // after formatting by a different text of the same length, on a shallow stack. Green on 1c671dd
  // (dropped), red when the prefix test is removed (the cut by length then lands on a line boundary
  // and the old line is read as a frame). Every author row stays green under that mutation.
  it('shallow stack, message replaced by another text: the stack is dropped, not cut', async () => {
    const err = await new Promise<Error>((resolve) => {
      setTimeout(() => {
        const e = new Error(`xx\n    at ${MARK}:1:1`);
        void e.stack;
        e.message = 'yy';
        resolve(e);
      }, 0);
    });
    expect(err.stack).toContain(MARK);
    expect(stackFrames(err.stack, err.message, err.name)).toBeUndefined();
  });

  it('shallow stack (timer callback): the planted line is not written', async () => {
    const err = await viaTimer();
    expect(stackFrames(err.stack, err.message, err.name) ?? '').not.toContain(MARK);
    expect(JSON.stringify(serializeError(err))).not.toContain(MARK);
  });

  it('deep stack with Error.stackTraceLimit raised: the planted line is not written', () => {
    const saved = Error.stackTraceLimit;
    Error.stackTraceLimit = Infinity;
    try {
      const err = shortened(new Error(`first line\n    at ${MARK}:1:1`));
      expect(stackFrames(err.stack, err.message, err.name) ?? '').not.toContain(MARK);
      expect(JSON.stringify(serializeError(err))).not.toContain(MARK);
    } finally {
      Error.stackTraceLimit = saved;
    }
  });
});
