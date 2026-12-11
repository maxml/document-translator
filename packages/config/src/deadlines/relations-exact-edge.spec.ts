import { assertDeadlines } from './assert';
import { loadDeadlines } from './index';

// assertDeadlines must refuse a set exactly when a relation of the ticket fails in exact arithmetic on the base values
// it was given. The loader accepts any plain decimal for a duration, so a base value can sit closer to an edge than a
// microsecond. Rounding either side of a comparison must not turn a failing relation into a passing one, nor the reverse.
const KINDS = ['finalize', 'inspect-upload', 'transcript-fetch', 'chat-turn', 'unit', 'prepare', 'pdf-run'];

function verdict(env: Record<string, string>): string {
  try {
    assertDeadlines(loadDeadlines(env), KINDS);
  } catch (e) {
    return (e as Error).message;
  }
  return 'ACCEPTED';
}

describe('a relation that fails by less than a microsecond is still refused', () => {
  it('refuses a text job maximum just under the job deadline of the text ceiling (7110 > 7109.9999996)', () => {
    expect(verdict({ TEXT_JOB_MAX_DEADLINE_S: '7109.9999996' })).toMatch(/text-ceiling-in-maximum/);
  });

  it('refuses a queue expiry just under two heartbeats plus the supervision interval (35 > 34.9999996)', () => {
    expect(
      verdict({ QUEUE_EXPIRY_S: '34.9999996', RUN_REAPER_INTERVAL_S: '30' }),
    ).toMatch(/heartbeats-in-expiry/);
  });
});

describe('a relation that holds by less than a microsecond is not refused', () => {
  it('accepts a claim lease just over the engine call (65 < 65.0000004)', () => {
    // Budget 280 - 65.0000004 - 65 = 149.9999996 still holds one model call of 125.
    expect(verdict({ MEMO_CLAIM_LEASE_S: '65.0000004' })).toBe('ACCEPTED');
  });
});
