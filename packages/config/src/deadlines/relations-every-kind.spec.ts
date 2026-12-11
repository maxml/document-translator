import { assertDeadlines, listRelations } from './assert';
import { loadDeadlines } from './index';

// Every kind the worker can register. The ticket: "Two handler deadlines grow with the document ... `pdf-run` ... and `prepare` ...
// Every other kind has a fixed one", and assertDeadlines checks that "every fixed handler deadline is longer than one fenced
// transaction timeout plus the connection wait". The fixed kinds are therefore every kind except `prepare` and `pdf-run`.
const KINDS = ['finalize', 'inspect-upload', 'transcript-fetch', 'chat-turn', 'unit', 'prepare', 'pdf-run'];

function violated(r: { left: { value: number }; op: string; right: { value: number } }): boolean {
  return r.op === '<' ? !(r.left.value < r.right.value) : !(r.left.value <= r.right.value);
}

function refusal(env: Record<string, string>): string {
  try {
    assertDeadlines(loadDeadlines(env), KINDS);
  } catch (e) {
    return (e as Error).message;
  }
  return 'NOT REFUSED';
}

// For each fixed kind, a set of base values in which that kind's handler deadline is not longer than the fenced transaction
// timeout plus the connection wait, while every other relation of the ticket holds (recomputed by hand from the ticket's rules).
const CASES: Record<string, { env: Record<string, string>; fencedWait: number; handler: number }> = {
  // 6 + 200 * 0.02 + 4 = 14; finalize 10.
  finalize: { env: { HANDLER_FINALIZE_S: '10' }, fencedWait: 14, handler: 10 },
  // sandbox 1 + scanner 1 = 2 < 10; inspect-upload 10 <= 14.
  'inspect-upload': {
    env: { SANDBOX_DEADLINE_S: '1', SCANNER_DEADLINE_S: '1', HANDLER_INSPECT_UPLOAD_S: '10' },
    fencedWait: 14,
    handler: 10,
  },
  // fetch 1 * (0 + 1) + 1 = 2 < 10; transcript-fetch 10 <= 14.
  'transcript-fetch': {
    env: { TRANSCRIPT_FETCH_TIMEOUT_S: '1', TRANSCRIPT_FETCH_RETRIES: '0', TRANSCRIPT_FETCH_BACKOFF_S: '1', HANDLER_TRANSCRIPT_FETCH_S: '10' },
    fencedWait: 14,
    handler: 10,
  },
  // model call 1 * (0 + 1) + 1 = 2 <= 10; chat-turn 10 <= 14.
  'chat-turn': {
    env: { PROVIDER_TIMEOUT_S: '1', PROVIDER_RETRIES: '0', PROVIDER_BACKOFF_S: '1', HANDLER_CHAT_TURN_S: '10' },
    fencedWait: 14,
    handler: 10,
  },
  // unit = 75 + 65 + 4 * 6 * 125 + 60 = 3200 at the shipped values. Wait 3300 gives 10 + 3300 = 3310 >= 3200.
  // Heartbeat 3400 > 3310; 2 * 3400 + 5 = 6805 <= expiry 6805; the four other fixed deadlines 4000 > 3310;
  // the text ceiling job is still 7110 (the wait is not part of the timeout); every other relation is untouched.
  unit: {
    env: {
      FENCED_TX_CONNECTION_WAIT_S: '3300',
      QUEUE_HEARTBEAT_INTERVAL_S: '3400',
      QUEUE_EXPIRY_S: '6805',
      HANDLER_FINALIZE_S: '4000',
      HANDLER_INSPECT_UPLOAD_S: '4000',
      HANDLER_TRANSCRIPT_FETCH_S: '4000',
      HANDLER_CHAT_TURN_S: '4000',
    },
    fencedWait: 3310,
    handler: 3200,
  },
};

describe('every fixed handler deadline is longer than one fenced transaction timeout plus the connection wait, for each fixed kind', () => {
  for (const [kind, { env, fencedWait, handler }] of Object.entries(CASES)) {
    it(`refuses a set where the ${kind} handler deadline (${handler}) is not longer than the fenced wait (${fencedWait}), naming both`, () => {
      const message = refusal(env);
      expect({ kind, refused: message !== 'NOT REFUSED' }).toEqual({ kind, refused: true });
      expect({ kind, namesKind: message.includes(kind) }).toEqual({ kind, namesKind: true });
      expect({ kind, namesBothValues: message.includes(`(${fencedWait})`) && message.includes(`(${handler})`) }).toEqual({
        kind,
        namesBothValues: true,
      });
    });

    it(`the ${kind} case is violated alone: no other relation of the list fails`, () => {
      const others = listRelations(loadDeadlines(env))
        .filter(violated)
        .filter((r) => !r.right.name.includes(kind));
      expect(others.map((r) => r.id)).toEqual([]);
    });
  }
});

describe('a derived value is the number the rule gives, not a binary rounding of it', () => {
  // 0.07 s a row is a plausible measured allowance. Rule, in exact arithmetic: timeout 6 + 300 * 0.07 = 27,
  // fenced wait 27 + 4 = 31 < heartbeat 40, 2 * 40 + 5 = 85 <= expiry 85, fixed handlers 120, 180, 120, 300 > 31,
  // text ceiling 170,000 bytes: 1700 units, ceil(1700 / 300) = 6 batches, prepare 120 + 6 * 27 = 282,
  // job 282 + 3200 + 3400 + 300 = 7182 <= maximum 7182. Every relation holds, so the set must be accepted,
  // and the timeout a caller passes on (and a job row stores) must be the rule's 27, not 27.000000000000004.
  const env = {
    FENCED_TX_PER_ROW_S: '0.07',
    FENCED_TX_ROWS: '300',
    QUEUE_HEARTBEAT_INTERVAL_S: '40',
    QUEUE_EXPIRY_S: '85',
    TEXT_JOB_MAX_DEADLINE_S: '7182',
  };

  it('gives the fenced timeout and the text job deadline the rule gives', () => {
    const d = loadDeadlines(env);
    expect(d.fencedTransactionTimeoutS).toBe(27);
    expect(d.textJobDeadlineS(170000)).toBe(7182);
  });

  it('accepts the set', () => {
    expect(refusal(env)).toBe('NOT REFUSED');
  });
});
