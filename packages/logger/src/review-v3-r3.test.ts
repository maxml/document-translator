import { createLogger, defineNames } from './index';

// Review lane j restart v3, round 3 (rv/j-telemetry-v3-r3.md), RV3R3-1: what W5 moved.
//
// W5 closed the worker's `name` field at its CALL SITE (apps/worker logging.ts `jobNameField`).
// The choke point every `name` crosses is the field registry (fields.ts `name: token`), and it
// still takes any lane h TOKEN: a PAT-shaped value with at most 8 digits passes. Any other writer
// of `name` (a new job hook, a plugin, the api) puts the PAT on stdout again. The property at the
// choke point: a PAT-shaped `name` is never written.

const PAT = 'ghp_rVjThreeR3NameFieldPatSecretAbCd1234';

function capture() {
  const raw: string[] = [];
  const logger = createLogger({ name: 'rvj3-r3', level: 'trace' }, {
    write: (c: string) => void raw.push(c),
  } as never);
  return { logger, raw: () => raw.join('') };
}

describe('RV3R3-1 W5 at the registry: the `name` field takes no PAT-shaped token', () => {
  // Superseded (ruling Y1): the name registry starts empty, so the reader registers the name first,
  // as the worker does (`defineNames([HEARTBEAT_JOB_NAME] as const)`).
  it('the reader is real: a registered name in `name` is written', () => {
    defineNames(['heartbeat'] as const);
    const { logger, raw } = capture();
    logger.info({ name: 'heartbeat' }, 'error');
    expect(raw()).toContain('"name":"heartbeat"');
  });

  it('a PAT-shaped `name` from any writer is not on the line', () => {
    const { logger, raw } = capture();
    logger.info({ name: PAT }, 'error');
    expect(raw()).not.toContain(PAT);
  });
});
