import { exactSeconds, FIXED_HANDLER_KINDS, type Deadlines } from './derive';

/** One checked relation: the left side must be `<` (shorter than) or `<=` (no longer than) the right side. */
export interface Relation {
  id: string;
  left: { name: string; value: number };
  op: '<' | '<=';
  right: { name: string; value: number };
}

/** The ids of the relations, in order. Fifteen ids: the fifteenth is the kinds relation. */
export const RELATION_IDS: readonly string[] = [
  'heartbeats-in-expiry',
  'fenced-wait-under-heartbeat',
  'fixed-handlers-over-fenced-wait',
  'run-reaper-in-expiry',
  'engine-call-under-lease',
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

function relation(
  id: string,
  leftName: string,
  leftValue: number,
  op: Relation['op'],
  rightName: string,
  rightValue: number,
): Relation {
  return {
    id,
    left: { name: leftName, value: exactSeconds(leftValue) },
    op,
    right: { name: rightName, value: exactSeconds(rightValue) },
  };
}

/** Every numeric relation of the given deadlines (fourteen of them; for the fixed handler kinds see below). */
export function listRelations(deadlines: Deadlines): Relation[] {
  const b = deadlines.base;
  const fencedWait = deadlines.fencedTransactionTimeoutS + b.FENCED_TX_CONNECTION_WAIT_S;
  return [
    relation('heartbeats-in-expiry', '2 * QUEUE_HEARTBEAT_INTERVAL_S + QUEUE_SUPERVISION_INTERVAL_S', 2 * b.QUEUE_HEARTBEAT_INTERVAL_S + b.QUEUE_SUPERVISION_INTERVAL_S, '<=', 'QUEUE_EXPIRY_S', b.QUEUE_EXPIRY_S),
    relation('fenced-wait-under-heartbeat', 'fencedTransactionTimeoutS + FENCED_TX_CONNECTION_WAIT_S', fencedWait, '<', 'QUEUE_HEARTBEAT_INTERVAL_S', b.QUEUE_HEARTBEAT_INTERVAL_S),
    ...FIXED_HANDLER_KINDS.map((kind) => relation(
      'fixed-handlers-over-fenced-wait',
      'fencedTransactionTimeoutS + FENCED_TX_CONNECTION_WAIT_S',
      fencedWait,
      '<',
      `handler deadline of ${kind}`,
      deadlines.fixedHandlerDeadlineS[kind],
    )),
    relation('run-reaper-in-expiry', 'RUN_REAPER_INTERVAL_S', b.RUN_REAPER_INTERVAL_S, '<=', 'QUEUE_EXPIRY_S', b.QUEUE_EXPIRY_S),
    relation('engine-call-under-lease', 'engineCallS', deadlines.engineCallS, '<', 'MEMO_CLAIM_LEASE_S', b.MEMO_CLAIM_LEASE_S),
    relation('model-call-in-budget', 'modelCallS', deadlines.modelCallS, '<=', 'bridgeImprovementBudgetS', deadlines.bridgeImprovementBudgetS),
    relation('text-ceiling-in-maximum', 'job deadline of a text file of TEXT_FILE_CEILING_BYTES', deadlines.textJobDeadlineS(b.TEXT_FILE_CEILING_BYTES), '<=', 'TEXT_JOB_MAX_DEADLINE_S', b.TEXT_JOB_MAX_DEADLINE_S),
    relation('translator-under-startup', 'PDF_TRANSLATOR_TIMEOUT_S', b.PDF_TRANSLATOR_TIMEOUT_S, '<', 'PDF_STARTUP_S', b.PDF_STARTUP_S),
    relation('sandbox-scanner-in-inspect', 'SANDBOX_DEADLINE_S + SCANNER_DEADLINE_S', b.SANDBOX_DEADLINE_S + b.SCANNER_DEADLINE_S, '<', 'HANDLER_INSPECT_UPLOAD_S', b.HANDLER_INSPECT_UPLOAD_S),
    relation('transcript-fetch-in-handler', 'TRANSCRIPT_FETCH_TIMEOUT_S * (TRANSCRIPT_FETCH_RETRIES + 1) + TRANSCRIPT_FETCH_BACKOFF_S', b.TRANSCRIPT_FETCH_TIMEOUT_S * (b.TRANSCRIPT_FETCH_RETRIES + 1) + b.TRANSCRIPT_FETCH_BACKOFF_S, '<', 'HANDLER_TRANSCRIPT_FETCH_S', b.HANDLER_TRANSCRIPT_FETCH_S),
    relation('model-call-in-chat-turn', 'modelCallS', deadlines.modelCallS, '<=', 'HANDLER_CHAT_TURN_S', b.HANDLER_CHAT_TURN_S),
    relation('header-before-body', 'HEADER_DEADLINE_S', b.HEADER_DEADLINE_S, '<', 'BODY_DEADLINE_S', b.BODY_DEADLINE_S),
    relation('renewals-in-upload-lease', '2 * UPLOAD_RENEW_INTERVAL_S', 2 * b.UPLOAD_RENEW_INTERVAL_S, '<=', 'UPLOAD_LEASE_S', b.UPLOAD_LEASE_S),
    relation('upload-reaper-in-lease', 'UPLOAD_REAPER_INTERVAL_S', b.UPLOAD_REAPER_INTERVAL_S, '<=', 'UPLOAD_LEASE_S', b.UPLOAD_LEASE_S),
  ];
}

/** Throws on the first violated relation, naming both values; also refuses a registered kind with no handler deadline. */
export function assertDeadlines(
  deadlines: Deadlines,
  registeredKinds: readonly string[],
  options?: { pages?: number },
): void {
  for (const item of listRelations(deadlines)) {
    const finite = Number.isFinite(item.left.value) && Number.isFinite(item.right.value);
    const holds = finite && (item.op === '<'
      ? item.left.value < item.right.value
      : item.left.value <= item.right.value);
    if (!holds) {
      const word = item.op === '<' ? 'shorter than' : 'no longer than';
      throw new Error(`deadline relation ${item.id} violated: ${item.left.name} (${item.left.value}) must be ${word} ${item.right.name} (${item.right.value})`);
    }
  }
  for (const kind of registeredKinds) {
    if (!deadlines.hasHandlerDeadline(kind)) {
      throw new Error(`deadline relation kinds-have-handler-deadline violated: item kind ${kind} has no handler deadline`);
    }
  }
  const pages = options?.pages;
  if (pages !== undefined) {
    deadlines.pdfRunDeadlineS(pages);
  }
}
