/* eslint-disable @typescript-eslint/no-explicit-any */
import { createLogger, serializeError } from './index';

// Review lane j restart v2, round 1 (rv/j-telemetry-v2-r1.md). Red tests at the choke points of
// the log line: serializeError (every error, logger and api reporter) and the final-line field
// registry (fields.ts) that the logger's streamWrite applies.

function capture() {
  const raw: string[] = [];
  const logger = createLogger({ level: 'trace', name: 'test-service' }, {
    write: (chunk: string) => void raw.push(chunk),
  } as never);
  return { logger, raw: () => raw.join('') };
}

describe('RV2-6 (T5): stack frames are read from the frames, not from message lines', () => {
  // errors.ts stackFrames() scans every line of `stack`, including the `Name: message` header,
  // which spans as many lines as the message has: a message line shaped `at x:1:1` is a "frame".
  const err = (): Error => new Error('bad upstream reply:\n    at RVJ2_STACK_LOG:1:1');

  it('serializeError (logger and api reporter) does not write a message line as a frame', () => {
    expect(JSON.stringify(serializeError(err()))).not.toContain('RVJ2_STACK_LOG');
  });

  it('the log line does not carry it either', () => {
    const { logger, raw } = capture();
    logger.error({ err: err() }, 'failed');
    expect(raw()).not.toContain('RVJ2_STACK_LOG');
  });
});

// Superseded (J4, specs/j-v3.md): the RV2-7 rows built `class LookupError extends AppError` whose
// constructor took an email and called `super(\`no account for ${email}\`)`. Under J4 the base
// constructor takes no message argument, so that class is a TYPE ERROR and this file would not
// compile. The property it pinned (an interpolating subclass cannot log user data) is owned by
// j-v3-app-error-types.test.ts (the type error, with @ts-expect-error) and
// j-v3-logger.test.ts (the runtime check and the log line and serializeError readers).

describe('RV2-8 (T3/T5): `msg` is not a free-text carrier for an error or a caller value', () => {
  // fields.ts registers `msg` with a policy that accepts any string. pino moves an Error's
  // message into `msg` when the error is the only argument (pino proto.js write()).
  it('logger.error(err) does not write the error message as msg', () => {
    const { logger, raw } = capture();
    logger.error(new Error('connect to db.internal failed for user RVJ2_PINO_MSG'));
    expect(raw()).not.toContain('RVJ2_PINO_MSG');
  });

  it('a `msg` key in the fields object (allowed by the T4 lint) is not written raw', () => {
    const { logger, raw } = capture();
    logger.info({ msg: 'login for bob reset code RVJ2_FIELD_MSG' });
    expect(raw()).not.toContain('RVJ2_FIELD_MSG');
  });
});

describe('RV2-9 (T3): a number / hex field does not accept a token-shaped secret', () => {
  // fields.ts registers tokenCount/maxTokens as `scalar` (token | number | boolean) and
  // trace_id/span_id as hex OR token, to keep the frozen deny-list RESTRAINT rows green.
  const pat = 'ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZaBcDeF1234';

  it.each(['tokenCount', 'maxTokens', 'trace_id', 'span_id'])('%s', (key) => {
    const { logger, raw } = capture();
    logger.info({ [key]: pat }, 'usage');
    expect(raw()).not.toContain(pat);
  });

  // lane h's TOKEN grammar caps digits at 8 so that a card or phone number does not pass; the
  // `id` policy accepts any safe integer and a 12-digit string, which undoes that cap.
  it.each([
    ['id as a number (16-digit card number)', 4111111111111111],
    ['id as a string (12-digit phone number)', '380501234567'],
  ])('%s is not written', (_label, value) => {
    const { logger, raw } = capture();
    logger.info({ id: value }, 'lookup');
    expect(raw()).not.toContain(String(value));
  });
});
