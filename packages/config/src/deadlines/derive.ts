import type { DeadlineBase } from '../slices/deadlines';

/** Seconds added to the `unit` handler deadline on top of its parts. Not a base value: it is part of the rule. */
export const UNIT_HANDLER_MARGIN_S = 60;

export const NS_PER_S = 1_000_000_000;
export function toNs(seconds: number): number {
  return Math.round(seconds * NS_PER_S);
}

/** The kinds whose handler deadline is one fixed number. */
export const FIXED_HANDLER_KINDS = ['finalize', 'inspect-upload', 'transcript-fetch', 'chat-turn', 'unit'] as const;
export type FixedHandlerKind = (typeof FIXED_HANDLER_KINDS)[number];
/** The kinds whose handler deadline grows with the input. */
export const GROWING_HANDLER_KINDS = ['prepare', 'pdf-run'] as const;
export type GrowingHandlerKind = (typeof GROWING_HANDLER_KINDS)[number];
/** Every item kind that has a handler deadline in this module. */
export const HANDLER_KINDS = [...FIXED_HANDLER_KINDS, ...GROWING_HANDLER_KINDS] as const;
export type HandlerKind = (typeof HANDLER_KINDS)[number];

export interface Deadlines {
  readonly base: Readonly<DeadlineBase>;
  readonly fencedTransactionTimeoutS: number;
  readonly engineCallS: number;
  readonly modelCallS: number;
  readonly bridgeDeadlineS: number;
  readonly bridgeImprovementBudgetS: number;
  readonly fixedHandlerDeadlineS: Readonly<Record<FixedHandlerKind, number>>;
  readonly unitHandlerDeadlineS: number;
  readonly prepareHandlerDeadlinePdfS: number;
  prepareHandlerDeadlineTextS(bytes: number): number;
  pdfRunDeadlineS(pages: number): number;
  pdfRunHandlerDeadlineS(pages: number): number;
  pdfJobDeadlineS(pages: number): number;
  textJobDeadlineS(bytes: number): number;
  hasHandlerDeadline(kind: string): boolean;
  /** Time kept free at the end of the stop grace period for the release transaction: one fenced write plus its connection wait. */
  readonly stopReleaseMarginS: number;
  /** How long the runtime waits for handlers after SIGTERM: STOP_GRACE_PERIOD_S minus the release margin, never below 0. */
  readonly shutdownWindowS: number;
  readonly fencedTransactionTimeoutNs: number;
  readonly engineCallNs: number;
  readonly modelCallNs: number;
  readonly bridgeImprovementBudgetNs: number;
  readonly fixedHandlerDeadlineNs: Readonly<Record<FixedHandlerKind, number>>;
  textJobDeadlineNs(bytes: number): number;
  readonly handlerKinds: readonly string[];
}

function ceilDiv(a: number, b: number): number {
  return Math.floor(a / b) + (a % b === 0 ? 0 : 1);
}

function safe(ns: number, what: string): number {
  if (!Number.isSafeInteger(ns)) {
    throw new Error(`${what} (${ns}) does not fit exact integer nanoseconds`);
  }
  return ns;
}

export function buildDeadlines(base: DeadlineBase): Deadlines {
  const b: Readonly<DeadlineBase> = Object.freeze({ ...base });

  const fencedTransactionTimeoutNs = safe(
    toNs(b.FENCED_TX_OVERHEAD_S) + b.FENCED_TX_ROWS * toNs(b.FENCED_TX_PER_ROW_S),
    'fencedTransactionTimeoutNs',
  );
  // The retries share the timeout of the call: a timeout is never followed by a second attempt.
  const engineCallNs = safe(
    toNs(b.ENGINE_TIMEOUT_S) + toNs(b.ENGINE_BACKOFF_S),
    'engineCallNs',
  );
  const modelCallNs = safe(
    toNs(b.PROVIDER_TIMEOUT_S) * (b.PROVIDER_RETRIES + 1) + toNs(b.PROVIDER_BACKOFF_S),
    'modelCallNs',
  );
  const bridgeDeadlineNs = safe(
    toNs(b.PDF_TRANSLATOR_TIMEOUT_S) - toNs(b.BRIDGE_MARGIN_S),
    'bridgeDeadlineNs',
  );
  const bridgeImprovementBudgetNs = safe(
    bridgeDeadlineNs - toNs(b.MEMO_CLAIM_LEASE_S) - engineCallNs,
    'bridgeImprovementBudgetNs',
  );
  const unitHandlerDeadlineNs = safe(
    toNs(b.MEMO_CLAIM_LEASE_S) + engineCallNs + b.FLAGGED_BLOCKS_PER_UNIT * b.TURN_CAP_PER_BLOCK * modelCallNs + toNs(UNIT_HANDLER_MARGIN_S),
    'unitHandlerDeadlineNs',
  );

  const fixedHandlerDeadlineNs: Readonly<Record<FixedHandlerKind, number>> = Object.freeze({
    finalize: toNs(b.HANDLER_FINALIZE_S),
    'inspect-upload': toNs(b.HANDLER_INSPECT_UPLOAD_S),
    'transcript-fetch': toNs(b.HANDLER_TRANSCRIPT_FETCH_S),
    'chat-turn': toNs(b.HANDLER_CHAT_TURN_S),
    unit: unitHandlerDeadlineNs,
  });
  const fixedHandlerDeadlineS: Readonly<Record<FixedHandlerKind, number>> = Object.freeze({
    finalize: fixedHandlerDeadlineNs.finalize / NS_PER_S,
    'inspect-upload': fixedHandlerDeadlineNs['inspect-upload'] / NS_PER_S,
    'transcript-fetch': fixedHandlerDeadlineNs['transcript-fetch'] / NS_PER_S,
    'chat-turn': fixedHandlerDeadlineNs['chat-turn'] / NS_PER_S,
    unit: fixedHandlerDeadlineNs.unit / NS_PER_S,
  });

  const prepareHandlerDeadlinePdfNs = safe(
    toNs(b.PREPARE_ALLOWANCE_S) + fencedTransactionTimeoutNs,
    'prepareHandlerDeadlinePdfNs',
  );

  const assertPages = (pages: number): void => {
    if (!Number.isInteger(pages) || pages < 1) {
      throw new Error(`pages (${pages}): expected an integer of at least 1`);
    }
  };
  const assertBytes = (bytes: number): void => {
    if (!Number.isInteger(bytes) || bytes < 0) {
      throw new Error(`bytes (${bytes}): expected an integer of at least 0`);
    }
  };
  const assertPageCeiling = (pages: number): void => {
    if (pages > b.PAGE_CEILING) {
      throw new Error(`pages (${pages}) exceeds PAGE_CEILING (${b.PAGE_CEILING}): no run deadline for this document`);
    }
  };

  const units = (bytes: number): number => ceilDiv(bytes, b.PREPARE_BYTES_PER_UNIT);
  const batches = (bytes: number): number => ceilDiv(units(bytes), b.FENCED_TX_ROWS);
  const prepareTextNs = (bytes: number): number => {
    return safe(
      toNs(b.PREPARE_ALLOWANCE_S) + batches(bytes) * fencedTransactionTimeoutNs,
      'prepareTextNs',
    );
  };
  const runDeadlineNs = (pages: number): number => {
    return safe(
      toNs(b.PDF_STARTUP_S) + pages * toNs(b.PDF_PER_PAGE_S),
      'pdfRunDeadlineNs',
    );
  };
  const runHandlerDeadlineNs = (pages: number): number => {
    return safe(runDeadlineNs(pages) + toNs(b.PDF_VERIFICATION_S), 'pdfRunHandlerDeadlineNs');
  };
  const jobDeadlineNs = (pages: number): number => {
    return safe(2 * runHandlerDeadlineNs(pages) + toNs(b.JOB_OVERHEAD_S), 'pdfJobDeadlineNs');
  };
  const textJobNs = (bytes: number): number => {
    return safe(
      prepareTextNs(bytes) + unitHandlerDeadlineNs + units(bytes) * toNs(b.TEXT_UNIT_ALLOWANCE_S) + toNs(b.JOB_OVERHEAD_S),
      'textJobDeadlineNs',
    );
  };

  const prepareHandlerDeadlineTextS = (bytes: number): number => {
    assertBytes(bytes);
    return prepareTextNs(bytes) / NS_PER_S;
  };
  const pdfRunDeadlineS = (pages: number): number => {
    assertPages(pages);
    assertPageCeiling(pages);
    return runDeadlineNs(pages) / NS_PER_S;
  };
  const pdfRunHandlerDeadlineS = (pages: number): number => {
    assertPages(pages);
    assertPageCeiling(pages);
    return runHandlerDeadlineNs(pages) / NS_PER_S;
  };
  const pdfJobDeadlineS = (pages: number): number => {
    assertPages(pages);
    assertPageCeiling(pages);
    return jobDeadlineNs(pages) / NS_PER_S;
  };
  const textJobDeadlineNs = (bytes: number): number => {
    assertBytes(bytes);
    return textJobNs(bytes);
  };
  const textJobDeadlineS = (bytes: number): number => {
    return textJobDeadlineNs(bytes) / NS_PER_S;
  };

  const growing: Record<GrowingHandlerKind, (n: number) => number> = {
    prepare: prepareHandlerDeadlineTextS,
    'pdf-run': pdfRunHandlerDeadlineS,
  };
  const stopReleaseMarginNs = safe(
    fencedTransactionTimeoutNs + toNs(b.FENCED_TX_CONNECTION_WAIT_S),
    'stopReleaseMarginNs',
  );
  const shutdownWindowNs = Math.max(0, toNs(b.STOP_GRACE_PERIOD_S) - stopReleaseMarginNs);
  const handlerKinds: readonly string[] = Object.freeze(
    Object.keys({ ...fixedHandlerDeadlineNs, ...growing }),
  );

  return Object.freeze({
    base: b,
    stopReleaseMarginS: stopReleaseMarginNs / NS_PER_S,
    shutdownWindowS: shutdownWindowNs / NS_PER_S,
    fencedTransactionTimeoutS: fencedTransactionTimeoutNs / NS_PER_S,
    engineCallS: engineCallNs / NS_PER_S,
    modelCallS: modelCallNs / NS_PER_S,
    bridgeDeadlineS: bridgeDeadlineNs / NS_PER_S,
    bridgeImprovementBudgetS: bridgeImprovementBudgetNs / NS_PER_S,
    fixedHandlerDeadlineS,
    unitHandlerDeadlineS: unitHandlerDeadlineNs / NS_PER_S,
    prepareHandlerDeadlinePdfS: prepareHandlerDeadlinePdfNs / NS_PER_S,
    prepareHandlerDeadlineTextS,
    pdfRunDeadlineS,
    pdfRunHandlerDeadlineS,
    pdfJobDeadlineS,
    textJobDeadlineS,
    hasHandlerDeadline(kind: string): boolean {
      return handlerKinds.includes(kind);
    },
    fencedTransactionTimeoutNs,
    engineCallNs,
    modelCallNs,
    bridgeImprovementBudgetNs,
    fixedHandlerDeadlineNs,
    textJobDeadlineNs,
    handlerKinds,
  });
}
