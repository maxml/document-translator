import type { DeadlineBase } from '../slices/deadlines';

/** Seconds added to the `unit` handler deadline on top of its parts. Not a base value: it is part of the rule. */
export const UNIT_HANDLER_MARGIN_S = 60;

/** The kinds whose handler deadline is one fixed number. */
export const FIXED_HANDLER_KINDS = ['finalize', 'inspect-upload', 'transcript-fetch', 'chat-turn', 'unit'] as const;
export type FixedHandlerKind = (typeof FIXED_HANDLER_KINDS)[number];
/** The kinds whose handler deadline grows with the input. */
export const GROWING_HANDLER_KINDS = ['prepare', 'pdf-run'] as const;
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
}

function ceilDiv(a: number, b: number): number {
  return Math.floor(a / b) + (a % b === 0 ? 0 : 1);
}

/** Derived values are rounded to a microsecond so a decimal allowance gives the number of the rule. */
function exact(x: number): number {
  return Math.round(x * 1e6) / 1e6;
}
export { exact as exactSeconds };

export function buildDeadlines(base: DeadlineBase): Deadlines {
  const b: Readonly<DeadlineBase> = Object.freeze({ ...base });

  const fencedTransactionTimeoutS = exact(b.FENCED_TX_OVERHEAD_S + b.FENCED_TX_ROWS * b.FENCED_TX_PER_ROW_S);
  const engineCallS = exact(b.ENGINE_TIMEOUT_S * (b.ENGINE_RETRIES + 1) + b.ENGINE_BACKOFF_S);
  const modelCallS = exact(b.PROVIDER_TIMEOUT_S * (b.PROVIDER_RETRIES + 1) + b.PROVIDER_BACKOFF_S);
  const bridgeDeadlineS = exact(b.PDF_TRANSLATOR_TIMEOUT_S - b.BRIDGE_MARGIN_S);
  const bridgeImprovementBudgetS = exact(bridgeDeadlineS - b.MEMO_CLAIM_LEASE_S - engineCallS);

  const unitHandlerDeadlineS = exact(
    b.MEMO_CLAIM_LEASE_S +
      engineCallS +
      b.FLAGGED_BLOCKS_PER_UNIT * b.TURN_CAP_PER_BLOCK * modelCallS +
      UNIT_HANDLER_MARGIN_S,
  );

  const fixedHandlerDeadlineS: Readonly<Record<FixedHandlerKind, number>> = Object.freeze({
    finalize: exact(b.HANDLER_FINALIZE_S),
    'inspect-upload': exact(b.HANDLER_INSPECT_UPLOAD_S),
    'transcript-fetch': exact(b.HANDLER_TRANSCRIPT_FETCH_S),
    'chat-turn': exact(b.HANDLER_CHAT_TURN_S),
    unit: unitHandlerDeadlineS,
  });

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
      throw new Error(
        `pages (${pages}) exceeds PAGE_CEILING (${b.PAGE_CEILING}): no run deadline for this document`,
      );
    }
  };

  const units = (bytes: number): number => ceilDiv(bytes, b.PREPARE_BYTES_PER_UNIT);
  const batches = (bytes: number): number => ceilDiv(units(bytes), b.FENCED_TX_ROWS);
  const prepareText = (bytes: number): number =>
    exact(b.PREPARE_ALLOWANCE_S + batches(bytes) * fencedTransactionTimeoutS);
  const runDeadline = (pages: number): number =>
    exact(b.PDF_STARTUP_S + pages * b.PDF_PER_PAGE_S);

  return Object.freeze({
    base: b,
    fencedTransactionTimeoutS,
    engineCallS,
    modelCallS,
    bridgeDeadlineS,
    bridgeImprovementBudgetS,
    fixedHandlerDeadlineS,
    unitHandlerDeadlineS,
    prepareHandlerDeadlinePdfS: exact(b.PREPARE_ALLOWANCE_S + fencedTransactionTimeoutS),
    prepareHandlerDeadlineTextS(bytes: number): number {
      assertBytes(bytes);
      return prepareText(bytes);
    },
    pdfRunDeadlineS(pages: number): number {
      assertPages(pages);
      assertPageCeiling(pages);
      return runDeadline(pages);
    },
    pdfRunHandlerDeadlineS(pages: number): number {
      assertPages(pages);
      assertPageCeiling(pages);
      return exact(runDeadline(pages) + b.PDF_VERIFICATION_S);
    },
    pdfJobDeadlineS(pages: number): number {
      assertPages(pages);
      assertPageCeiling(pages);
      return exact(2 * (runDeadline(pages) + b.PDF_VERIFICATION_S) + b.JOB_OVERHEAD_S);
    },
    textJobDeadlineS(bytes: number): number {
      assertBytes(bytes);
      return exact(
        prepareText(bytes) +
          unitHandlerDeadlineS +
          units(bytes) * b.TEXT_UNIT_ALLOWANCE_S +
          b.JOB_OVERHEAD_S,
      );
    },
    hasHandlerDeadline(kind: string): boolean {
      return (HANDLER_KINDS as readonly string[]).includes(kind);
    },
  });
}
