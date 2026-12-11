import { AppError, serializeError, stackFrames } from './index';

// Review lane j restart v3, round 1 (rv/j-telemetry-v3-r1.md), RV3-2 at the choke point
// `stackFrames` (shared by the log line, the api reporter and the span exporter).
//
// J3: "lines are taken from error.stack with the length of String(error) removed first". The
// code cuts the header by the line count of the MESSAGE and checks that the header ends with the
// message. String(error) is `${name}: ${message}`: a name with a line break, or a message that
// was changed after the stack was formatted (V8 formats the header on the first `.stack` read),
// leaves header lines below the cut, and each frame-shaped one is written as a frame.

const MARK_NAME = 'RVJ3NAMEFRAME_secret';
const MARK_MUT = 'RVJ3MUTFRAME_secret';

const PROBE_TEXT = 'rvj3 r1 probe static text';
class ProbeError extends AppError {
  static override readonly message = PROBE_TEXT;
  static {
    AppError.register(this);
  }
  readonly code = 'RVJ3_FIRST_PROBE';
}

function nameError(): Error {
  class NameErr extends Error {}
  NameErr.prototype.name = `am\n    at ${MARK_NAME}:1:1\nB`;
  return new NameErr('m');
}

function mutatedError(): Error {
  const err = new Error(`first line\n    at ${MARK_MUT}:1:1`);
  void err.stack; // formatted now
  err.message = 'first line';
  return err;
}

describe('RV3-2 J3: the header is String(error), whatever its name or later message', () => {
  // Superseded (ruling W1, review v3r3): the probe expected real frames from a PLAIN Error through
  // stackFrames. Frames are produced only for an AppError stack now, so the probe reads them through
  // an AppError and asserts that a plain Error yields none.
  it('the probe is real: the stack has the planted line, an AppError keeps its real frames, a plain Error none', () => {
    const err = nameError();
    expect(err.stack).toContain(MARK_NAME);
    const app = new ProbeError();
    expect(stackFrames(app.stack, PROBE_TEXT, app.name)).toMatch(/[/\\][^\n]*:\d+:\d+/);
    expect(stackFrames(new Error('x').stack, 'x')).toBeUndefined();
  });

  it('a name with a line break puts none of its lines on the frames', () => {
    const err = nameError();
    expect(stackFrames(err.stack, err.message) ?? '').not.toContain(MARK_NAME);
    expect(JSON.stringify(serializeError(err))).not.toContain(MARK_NAME);
  });

  it('a message shortened after the stack was formatted puts none of the old lines on the frames', () => {
    const err = mutatedError();
    expect(stackFrames(err.stack, err.message) ?? '').not.toContain(MARK_MUT);
    expect(JSON.stringify(serializeError(err))).not.toContain(MARK_MUT);
  });
});
