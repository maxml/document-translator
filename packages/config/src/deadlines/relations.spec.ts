import { assertDeadlines, listRelations, RELATION_IDS } from './assert';
import { loadDeadlines } from './index';

const KINDS = ['finalize', 'inspect-upload', 'transcript-fetch', 'chat-turn', 'unit', 'prepare', 'pdf-run'];

// The relations of the ticket, written out here. A relation added to the code without a case below fails the count test.
const IDS = [
  'heartbeats-in-expiry',
  'fenced-wait-under-heartbeat',
  'fixed-handlers-over-fenced-wait',
  'run-reaper-in-expiry',
  'engine-call-under-lease',
  'engine-work-ends-before-wait',
  'model-call-in-budget',
  'text-ceiling-in-maximum',
  'translator-under-startup',
  'sandbox-scanner-in-inspect',
  'transcript-fetch-in-handler',
  'model-call-in-chat-turn',
  'header-before-body',
  'renewals-in-upload-lease',
  'upload-reaper-in-lease',
  'kinds-have-handler-deadline',
];

// One base value changed so that exactly this relation fails, and the message that must name both values.
const CASES: Record<string, { env: Record<string, string>; message: string }> = {
  'heartbeats-in-expiry': {
    env: { QUEUE_HEARTBEAT_INTERVAL_S: '28' },
    message:
      'deadline relation heartbeats-in-expiry violated: 2 * QUEUE_HEARTBEAT_INTERVAL_S + QUEUE_SUPERVISION_INTERVAL_S (61) must be no longer than QUEUE_EXPIRY_S (60)',
  },
  'fenced-wait-under-heartbeat': {
    env: { FENCED_TX_CONNECTION_WAIT_S: '11' },
    message:
      'deadline relation fenced-wait-under-heartbeat violated: fencedTransactionTimeoutS + FENCED_TX_CONNECTION_WAIT_S (21) must be shorter than QUEUE_HEARTBEAT_INTERVAL_S (15)',
  },
  'fixed-handlers-over-fenced-wait': {
    env: { HANDLER_FINALIZE_S: '10' },
    message:
      'deadline relation fixed-handlers-over-fenced-wait violated: fencedTransactionTimeoutS + FENCED_TX_CONNECTION_WAIT_S (14) must be shorter than handler deadline of finalize (10)',
  },
  'run-reaper-in-expiry': {
    env: { RUN_REAPER_INTERVAL_S: '61' },
    message: 'deadline relation run-reaper-in-expiry violated: RUN_REAPER_INTERVAL_S (61) must be no longer than QUEUE_EXPIRY_S (60)',
  },
  'engine-call-under-lease': {
    env: { MEMO_CLAIM_LEASE_S: '60' },
    message: 'deadline relation engine-call-under-lease violated: engineCallS (65) must be shorter than MEMO_CLAIM_LEASE_S (60)',
  },
  'engine-work-ends-before-wait': {
    env: { ENGINE_WORK_LIMIT_S: '53' },
    message:
      'deadline relation engine-work-ends-before-wait violated: ENGINE_WORK_LIMIT_S (LT_TIMEOUT of the engine) + ENGINE_BACKOFF_S + 3 (61) must be no longer than ENGINE_TIMEOUT_S (60)',
  },
  'model-call-in-budget': {
    env: { MEMO_CLAIM_LEASE_S: '91' },
    message: 'deadline relation model-call-in-budget violated: modelCallS (125) must be no longer than bridgeImprovementBudgetS (124)',
  },
  'text-ceiling-in-maximum': {
    env: { TEXT_FILE_CEILING_BYTES: '175000' },
    message:
      'deadline relation text-ceiling-in-maximum violated: job deadline of a text file of TEXT_FILE_CEILING_BYTES (7210) must be no longer than TEXT_JOB_MAX_DEADLINE_S (7200)',
  },
  'translator-under-startup': {
    env: { PDF_STARTUP_S: '300' },
    message:
      'deadline relation translator-under-startup violated: PDF_TRANSLATOR_TIMEOUT_S (300) must be shorter than PDF_STARTUP_S (300)',
  },
  'sandbox-scanner-in-inspect': {
    env: { SCANNER_DEADLINE_S: '200' },
    message:
      'deadline relation sandbox-scanner-in-inspect violated: SANDBOX_DEADLINE_S + SCANNER_DEADLINE_S (230) must be shorter than HANDLER_INSPECT_UPLOAD_S (180)',
  },
  'transcript-fetch-in-handler': {
    env: { HANDLER_TRANSCRIPT_FETCH_S: '90' },
    message:
      'deadline relation transcript-fetch-in-handler violated: TRANSCRIPT_FETCH_TIMEOUT_S * (TRANSCRIPT_FETCH_RETRIES + 1) + TRANSCRIPT_FETCH_BACKOFF_S (95) must be shorter than HANDLER_TRANSCRIPT_FETCH_S (90)',
  },
  'model-call-in-chat-turn': {
    env: { HANDLER_CHAT_TURN_S: '100' },
    message: 'deadline relation model-call-in-chat-turn violated: modelCallS (125) must be no longer than HANDLER_CHAT_TURN_S (100)',
  },
  'header-before-body': {
    env: { HEADER_DEADLINE_S: '400' },
    message: 'deadline relation header-before-body violated: HEADER_DEADLINE_S (400) must be shorter than BODY_DEADLINE_S (300)',
  },
  'renewals-in-upload-lease': {
    env: { UPLOAD_RENEW_INTERVAL_S: '31' },
    message: 'deadline relation renewals-in-upload-lease violated: 2 * UPLOAD_RENEW_INTERVAL_S (62) must be no longer than UPLOAD_LEASE_S (60)',
  },
  'upload-reaper-in-lease': {
    env: { UPLOAD_REAPER_INTERVAL_S: '61' },
    message: 'deadline relation upload-reaper-in-lease violated: UPLOAD_REAPER_INTERVAL_S (61) must be no longer than UPLOAD_LEASE_S (60)',
  },
};

// The violation test, written out here and not taken from the module.
function violated(r: { left: { value: number }; op: string; right: { value: number } }): boolean {
  return r.op === '<' ? !(r.left.value < r.right.value) : !(r.left.value <= r.right.value);
}

describe('the shipped table passes for 3 pages and for the page ceiling, 401 pages is refused', () => {
  const shipped = loadDeadlines({});

  it('passes on the shipped values with every kind and no page count', () => {
    expect(() => assertDeadlines(shipped, KINDS)).not.toThrow();
  });

  it('passes for a 3-page document and for a document of the page ceiling', () => {
    expect(() => assertDeadlines(shipped, KINDS, { pages: 3 })).not.toThrow();
    expect(() => assertDeadlines(shipped, KINDS, { pages: 400 })).not.toThrow();
  });

  it('refuses the run deadline for one page more, naming both values', () => {
    expect(() => assertDeadlines(shipped, KINDS, { pages: 401 })).toThrow(
      'pages (401) exceeds PAGE_CEILING (400)',
    );
  });

  it('lists the relations of the ticket and one case per relation, so the two lists cannot drift apart', () => {
    expect([...RELATION_IDS]).toEqual(IDS);
    expect(Object.keys(CASES)).toEqual(IDS.filter((id) => id !== 'kinds-have-handler-deadline'));
    const listed = new Set(listRelations(shipped).map((r) => r.id));
    expect([...listed]).toEqual(IDS.filter((id) => id !== 'kinds-have-handler-deadline'));
    expect(listRelations(shipped)).toHaveLength(19);
  });

  it('holds every listed relation on the shipped values', () => {
    expect(listRelations(shipped).filter(violated)).toEqual([]);
  });
});

describe('each relation, violated alone, is refused with both values named', () => {
  for (const [id, { env, message }] of Object.entries(CASES)) {
    it(`${id}`, () => {
      const d = loadDeadlines(env);
      // Violated alone: this relation and no other.
      const failing = listRelations(d).filter(violated);
      expect(failing.map((r) => r.id)).toEqual([id]);
      expect(() => assertDeadlines(d, KINDS)).toThrow(message);
    });
  }

  it('kinds-have-handler-deadline: a kind with no handler deadline is refused by name', () => {
    const shipped = loadDeadlines({});
    expect(() => assertDeadlines(shipped, [...KINDS, 'mystery'])).toThrow(
      'deadline relation kinds-have-handler-deadline violated: item kind mystery has no handler deadline',
    );
    expect(() => assertDeadlines(shipped, ['constructor'])).toThrow(/item kind constructor has no handler deadline/);
    expect(() => assertDeadlines(shipped, [])).not.toThrow();
  });

  it('the relations on the edge hold exactly at the edge', () => {
    // 2 * 20 + 5 = 45 fits a 45 second expiry; run reaper 60 is no longer than a 60 second expiry; the model call fits a budget of its own size.
    expect(() => assertDeadlines(loadDeadlines({ QUEUE_EXPIRY_S: '45', RUN_REAPER_INTERVAL_S: '45', QUEUE_HEARTBEAT_INTERVAL_S: '20' }), KINDS)).not.toThrow();
    expect(() => assertDeadlines(loadDeadlines({ MEMO_CLAIM_LEASE_S: '90' }), KINDS)).not.toThrow();
    expect(() => assertDeadlines(loadDeadlines({ HANDLER_CHAT_TURN_S: '125' }), KINDS)).not.toThrow();
    expect(() => assertDeadlines(loadDeadlines({ TEXT_FILE_CEILING_BYTES: '174500' }), KINDS)).not.toThrow();
    expect(() => assertDeadlines(loadDeadlines({ TEXT_FILE_CEILING_BYTES: '174501' }), KINDS)).toThrow(
      /text-ceiling-in-maximum/,
    );
  });
});
