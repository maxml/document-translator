import { FIXED_HANDLER_KINDS, HANDLER_KINDS, NS_PER_S, toNs, type Deadlines } from './derive';

export interface Relation {
  id: string;
  left: { name: string; value: number; ns: number };
  op: '<' | '<=';
  right: { name: string; value: number; ns: number };
}

/** The engine ends a request that passed its work limit at its next check, about two seconds later; one more second of slack. */
export const ENGINE_KILL_DELAY_S = 3;

export const RELATION_IDS: readonly string[] = [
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

function relation(
  id: string,
  leftName: string,
  leftNs: number,
  op: Relation['op'],
  rightName: string,
  rightNs: number,
): Relation {
  const left = { name: leftName, value: leftNs / NS_PER_S, ns: leftNs };
  const right = { name: rightName, value: rightNs / NS_PER_S, ns: rightNs };
  return { id, left, op, right };
}

export function listRelations(deadlines: Deadlines): Relation[] {
  const b = deadlines.base;
  const fencedWait = deadlines.fencedTransactionTimeoutNs + toNs(b.FENCED_TX_CONNECTION_WAIT_S);
  return [
    relation('heartbeats-in-expiry', '2 * QUEUE_HEARTBEAT_INTERVAL_S + QUEUE_SUPERVISION_INTERVAL_S', 2 * toNs(b.QUEUE_HEARTBEAT_INTERVAL_S) + toNs(b.QUEUE_SUPERVISION_INTERVAL_S), '<=', 'QUEUE_EXPIRY_S', toNs(b.QUEUE_EXPIRY_S)),
    relation('fenced-wait-under-heartbeat', 'fencedTransactionTimeoutS + FENCED_TX_CONNECTION_WAIT_S', fencedWait, '<', 'QUEUE_HEARTBEAT_INTERVAL_S', toNs(b.QUEUE_HEARTBEAT_INTERVAL_S)),
    ...FIXED_HANDLER_KINDS.map((kind) => relation('fixed-handlers-over-fenced-wait', 'fencedTransactionTimeoutS + FENCED_TX_CONNECTION_WAIT_S', fencedWait, '<', `handler deadline of ${kind}`, deadlines.fixedHandlerDeadlineNs[kind])),
    relation('run-reaper-in-expiry', 'RUN_REAPER_INTERVAL_S', toNs(b.RUN_REAPER_INTERVAL_S), '<=', 'QUEUE_EXPIRY_S', toNs(b.QUEUE_EXPIRY_S)),
    relation('engine-call-under-lease', 'engineCallS', deadlines.engineCallNs, '<', 'MEMO_CLAIM_LEASE_S', toNs(b.MEMO_CLAIM_LEASE_S)),
    // The engine does not notice a client that went away: it ends a request only after its own work limit and a kill
    // delay. A text sent at the end of the start window must therefore be ended by the engine before the worker stops
    // waiting for it, or an abandoned request keeps the engine busy for the next ones. This also refuses a start window
    // (ENGINE_BACKOFF_S) longer than the timeout, because the work limit and the kill delay are positive.
    relation('engine-work-ends-before-wait', 'ENGINE_WORK_LIMIT_S (LT_TIMEOUT of the engine) + ENGINE_BACKOFF_S + 3', toNs(b.ENGINE_WORK_LIMIT_S) + toNs(b.ENGINE_BACKOFF_S) + toNs(ENGINE_KILL_DELAY_S), '<=', 'ENGINE_TIMEOUT_S', toNs(b.ENGINE_TIMEOUT_S)),
    relation('model-call-in-budget', 'modelCallS', deadlines.modelCallNs, '<=', 'bridgeImprovementBudgetS', deadlines.bridgeImprovementBudgetNs),
    relation('text-ceiling-in-maximum', 'job deadline of a text file of TEXT_FILE_CEILING_BYTES', deadlines.textJobDeadlineNs(b.TEXT_FILE_CEILING_BYTES), '<=', 'TEXT_JOB_MAX_DEADLINE_S', toNs(b.TEXT_JOB_MAX_DEADLINE_S)),
    relation('translator-under-startup', 'PDF_TRANSLATOR_TIMEOUT_S', toNs(b.PDF_TRANSLATOR_TIMEOUT_S), '<', 'PDF_STARTUP_S', toNs(b.PDF_STARTUP_S)),
    relation('sandbox-scanner-in-inspect', 'SANDBOX_DEADLINE_S + SCANNER_DEADLINE_S', toNs(b.SANDBOX_DEADLINE_S) + toNs(b.SCANNER_DEADLINE_S), '<', 'HANDLER_INSPECT_UPLOAD_S', toNs(b.HANDLER_INSPECT_UPLOAD_S)),
    relation('transcript-fetch-in-handler', 'TRANSCRIPT_FETCH_TIMEOUT_S * (TRANSCRIPT_FETCH_RETRIES + 1) + TRANSCRIPT_FETCH_BACKOFF_S', toNs(b.TRANSCRIPT_FETCH_TIMEOUT_S) * (b.TRANSCRIPT_FETCH_RETRIES + 1) + toNs(b.TRANSCRIPT_FETCH_BACKOFF_S), '<', 'HANDLER_TRANSCRIPT_FETCH_S', toNs(b.HANDLER_TRANSCRIPT_FETCH_S)),
    relation('model-call-in-chat-turn', 'modelCallS', deadlines.modelCallNs, '<=', 'HANDLER_CHAT_TURN_S', toNs(b.HANDLER_CHAT_TURN_S)),
    relation('header-before-body', 'HEADER_DEADLINE_S', toNs(b.HEADER_DEADLINE_S), '<', 'BODY_DEADLINE_S', toNs(b.BODY_DEADLINE_S)),
    relation('renewals-in-upload-lease', '2 * UPLOAD_RENEW_INTERVAL_S', 2 * toNs(b.UPLOAD_RENEW_INTERVAL_S), '<=', 'UPLOAD_LEASE_S', toNs(b.UPLOAD_LEASE_S)),
    relation('upload-reaper-in-lease', 'UPLOAD_REAPER_INTERVAL_S', toNs(b.UPLOAD_REAPER_INTERVAL_S), '<=', 'UPLOAD_LEASE_S', toNs(b.UPLOAD_LEASE_S)),
  ];
}

export function assertDeadlines(deadlines: Deadlines, registeredKinds: readonly string[], options?: { pages?: number }): void {
  for (const item of listRelations(deadlines)) {
    const safe = Number.isSafeInteger(item.left.ns) && Number.isSafeInteger(item.right.ns);
    const holds = safe && (item.op === '<' ? item.left.ns < item.right.ns : item.left.ns <= item.right.ns);
    if (!holds) {
      const word = item.op === '<' ? 'shorter than' : 'no longer than';
      throw new Error(`deadline relation ${item.id} violated: ${item.left.name} (${item.left.value}) must be ${word} ${item.right.name} (${item.right.value})`);
    }
  }
  for (const kind of HANDLER_KINDS) {
    if (!deadlines.handlerKinds.includes(kind)) {
      throw new Error(`deadline relation kinds-have-handler-deadline violated: item kind ${kind} has no handler deadline`);
    }
  }
  for (const name of deadlines.handlerKinds) {
    if (!(HANDLER_KINDS as readonly string[]).includes(name)) {
      throw new Error(`deadline relation kinds-have-handler-deadline violated: handler deadline of ${name} belongs to no kind of the kind table`);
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
