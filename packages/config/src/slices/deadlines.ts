/**
 * These are the base deadline values of the service. Derived values live in
 * `../deadlines/`, and no derived value has a variable.
 */
import { defineSlice, type Variable } from './slice';

type DeadlineKind = 'seconds' | 'count' | 'positiveInteger';

const deadlineTable = {
  QUEUE_EXPIRY_S: { kind: 'seconds', comment: 'Queue item expiry, in seconds.', local: '60' },
  QUEUE_SUPERVISION_INTERVAL_S: { kind: 'seconds', comment: 'Queue supervision interval, in seconds.', local: '5' },
  QUEUE_HEARTBEAT_INTERVAL_S: { kind: 'seconds', comment: 'Queue heartbeat interval, in seconds.', local: '15' },
  FENCED_TX_ROWS: { kind: 'positiveInteger', comment: 'Rows per fenced transaction of a batching handler, in rows.', local: '200' },
  FENCED_TX_OVERHEAD_S: { kind: 'seconds', comment: 'Fenced transaction overhead allowance, in seconds.', local: '6' },
  FENCED_TX_PER_ROW_S: { kind: 'seconds', comment: 'Allowance per row of a fenced transaction, in seconds.', local: '0.02' },
  FENCED_TX_CONNECTION_WAIT_S: { kind: 'seconds', comment: 'Connection wait of a fenced transaction, in seconds.', local: '4' },
  STOP_GRACE_PERIOD_S: { kind: 'seconds', comment: 'Stop grace period, in seconds.', local: '30' },
  RUN_REAPER_INTERVAL_S: { kind: 'seconds', comment: 'Run reaper interval, in seconds.', local: '30' },
  ENGINE_TIMEOUT_S: { kind: 'seconds', comment: 'Timeout of one translation engine call with its retries, in seconds; at least ENGINE_WORK_LIMIT_S plus ENGINE_BACKOFF_S plus 3, which the deadline relations check at start.', local: '60' },
  ENGINE_WORK_LIMIT_S: { kind: 'seconds', comment: 'How long the translation engine works on one request before it ends the request, in seconds; the engine container takes it as its LT_TIMEOUT.', local: '50' },
  ENGINE_RETRIES: { kind: 'count', comment: 'Translation engine retry count inside the timeout, in retries.', local: '1' },
  ENGINE_BACKOFF_S: { kind: 'seconds', comment: 'How long after the start of an engine call its text may still be sent, first or again, in seconds; at most ENGINE_TIMEOUT_S, which the deadline relations check at start.', local: '5' },
  MEMO_CLAIM_LEASE_S: { kind: 'seconds', comment: 'Memo claim lease, in seconds.', local: '75' },
  PROVIDER_TIMEOUT_S: { kind: 'seconds', comment: 'Model provider call timeout, in seconds.', local: '60' },
  PROVIDER_RETRIES: { kind: 'count', comment: 'Model provider retry count, in retries.', local: '1' },
  PROVIDER_BACKOFF_S: { kind: 'seconds', comment: 'Model provider backoff, in seconds.', local: '5' },
  TURN_CAP_PER_BLOCK: { kind: 'positiveInteger', comment: 'Turn cap per block, in turns.', local: '6' },
  FLAGGED_BLOCKS_PER_UNIT: { kind: 'positiveInteger', comment: 'Flagged blocks improved per unit, in blocks.', local: '4' },
  PDF_TRANSLATOR_TIMEOUT_S: { kind: 'seconds', comment: 'Maximum PDF engine translator timeout, in seconds.', local: '300' },
  BRIDGE_MARGIN_S: { kind: 'seconds', comment: 'Bridge margin, in seconds.', local: '20' },
  PDF_STARTUP_S: { kind: 'seconds', comment: 'PDF start-up allowance, in seconds.', local: '360' },
  PDF_PER_PAGE_S: { kind: 'seconds', comment: 'PDF per-page allowance, in seconds.', local: '15' },
  PDF_VERIFICATION_S: { kind: 'seconds', comment: 'PDF verification allowance, in seconds.', local: '60' },
  JOB_OVERHEAD_S: { kind: 'seconds', comment: 'Job overhead allowance, in seconds.', local: '300' },
  PAGE_CEILING: { kind: 'positiveInteger', comment: 'Page ceiling in pages; no plan page limit may pass it.', local: '400' },
  TEXT_JOB_MAX_DEADLINE_S: { kind: 'seconds', comment: 'Maximum deadline of a text or subtitle job, in seconds.', local: '7200' },
  TEXT_FILE_CEILING_BYTES: { kind: 'positiveInteger', comment: 'Text file ceiling in bytes (170000 bytes = 170 kB); no plan text or subtitle size limit may pass it.', local: '170000' },
  TEXT_UNIT_ALLOWANCE_S: { kind: 'seconds', comment: 'Allowance per unit of a text or subtitle job, in seconds.', local: '2' },
  PREPARE_ALLOWANCE_S: { kind: 'seconds', comment: '`prepare` allowance for parsing and splitting, in seconds.', local: '120' },
  PREPARE_BYTES_PER_UNIT: { kind: 'positiveInteger', comment: 'Source text counted per unit when sizing the `prepare` deadline, in bytes.', local: '100' },
  HANDLER_FINALIZE_S: { kind: 'seconds', comment: 'Handler deadline of the `finalize` item kind, in seconds.', local: '120' },
  HANDLER_INSPECT_UPLOAD_S: { kind: 'seconds', comment: 'Handler deadline of the `inspect-upload` item kind, in seconds.', local: '180' },
  HANDLER_TRANSCRIPT_FETCH_S: { kind: 'seconds', comment: 'Handler deadline of the `transcript-fetch` item kind, in seconds.', local: '120' },
  HANDLER_CHAT_TURN_S: { kind: 'seconds', comment: 'Handler deadline of the `chat-turn` item kind, in seconds.', local: '300' },
  SANDBOX_DEADLINE_S: { kind: 'seconds', comment: 'Sandbox deadline, in seconds.', local: '30' },
  SCANNER_DEADLINE_S: { kind: 'seconds', comment: 'Scanner deadline, in seconds.', local: '60' },
  TRANSCRIPT_FETCH_TIMEOUT_S: { kind: 'seconds', comment: 'Transcript fetch timeout, in seconds.', local: '45' },
  TRANSCRIPT_FETCH_RETRIES: { kind: 'count', comment: 'Transcript fetch retry count, in retries.', local: '1' },
  TRANSCRIPT_FETCH_BACKOFF_S: { kind: 'seconds', comment: 'Transcript fetch backoff, in seconds.', local: '5' },
  HEADER_DEADLINE_S: { kind: 'seconds', comment: 'Upload header deadline, in seconds.', local: '10' },
  BODY_DEADLINE_S: { kind: 'seconds', comment: 'Upload body deadline, in seconds.', local: '300' },
  CONNECTION_CHECK_S: { kind: 'seconds', comment: 'Connection check, in seconds.', local: '1' },
  UPLOAD_LEASE_S: { kind: 'seconds', comment: 'Upload receive lease, in seconds.', local: '60' },
  UPLOAD_RENEW_INTERVAL_S: { kind: 'seconds', comment: 'Upload lease renew interval, in seconds.', local: '20' },
  UPLOAD_REAPER_INTERVAL_S: { kind: 'seconds', comment: 'Upload reaper interval, in seconds.', local: '30' },
  HEALTH_CHECK_INTERVAL_S: { kind: 'seconds', comment: 'Health check interval of the service list, in seconds.', local: '15' },
} as const;

type DeadlineName = keyof typeof deadlineTable;
type DeadlineSlice = {
  [Name in DeadlineName]: Variable<number>;
};

function makeDeadlineParser(name: string, kind: DeadlineKind): (raw: string) => number {
  const expectation =
    kind === 'seconds'
      ? 'a positive number of at most 9000000 seconds with at most 9 decimals'
      : kind === 'count'
        ? 'a non-negative integer'
        : 'a positive integer';

  return (raw: string): number => {
    const reject = (): never => {
      throw new Error(`${name} "${raw}": expected ${expectation}`);
    };
    const text = raw.trim();

    if (!/^\d+(\.\d+)?$/.test(text)) {
      reject();
    }

    const value = Number(text);
    const valid =
      Number.isFinite(value) &&
      (kind === 'seconds'
        ? value > 0 &&
          value <= 9000000 &&
          (text.includes('.') ? (text.split('.')[1] ?? '').replace(/0+$/, '').length <= 9 : true)
        : kind === 'count'
          ? Number.isInteger(value) && value >= 0
          : Number.isInteger(value) && value > 0);

    if (!valid) {
      reject();
    }

    return value;
  };
}

function buildDeadlineSlice(): DeadlineSlice {
  const slice = {} as DeadlineSlice;

  for (const name of Object.keys(deadlineTable) as DeadlineName[]) {
    const spec = deadlineTable[name];
    slice[name] = {
      comment: spec.comment,
      parse: makeDeadlineParser(name, spec.kind),
      local: spec.local,
    };
  }

  return slice;
}

export const deadlinesSlice = defineSlice(buildDeadlineSlice());

export type DeadlineBase = { [K in keyof typeof deadlinesSlice]: number };
