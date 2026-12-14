import type { Deadlines } from '@document-translator/config';
import type { DbClient } from '@document-translator/db';
import type { EngineAdapter } from '@document-translator/engine';
import type { FileStore } from '@document-translator/storage';
import type { Memo } from '@document-translator/memo';
import type { HeldAttempt, Queue } from '@document-translator/queue';
import type { AcceptResult, AcceptTranslation } from './accept';

/** What a post-engine step is given for one unit. It is text only: nothing here depends on the file format. */
export interface PostEngineInput {
  held: HeldAttempt;
  signal: AbortSignal;
  /**
   * A time limit of this one step that the caller has put into `signal` (the PDF bridge's string budget). When it has
   * fired, the step ends with its own record (`run_timeout`) instead of treating the stop as the item's: only an abort of
   * `signal` that `limit` does not explain is the item being stopped, and is thrown.
   */
  limit?: AbortSignal;
  jobId: string;
  unitId: string;
  position: number;
  sourceLanguage: string;
  targetLanguage: string;
  /** The unit's source text, protected spans in place. */
  sourceText: string;
  /** The text the unit would get now: the assembled engine answer, or the raw answer when it could not be assembled. */
  candidate: string;
  /** Why the candidate failed the unit check; null when it passed. */
  failure: string | null;
  /** The unit check, bound to this unit: an edit is kept only when it passes. */
  check: (text: string) => AcceptResult;
  /** Every unit of the document in order, with the result it has so far (null while it is not translated). Read on demand. */
  units: () => Promise<Array<{ position: number; sourceText: string; resultText: string | null }>>;
}

/** `text` is the replacement for the candidate (it passed `check`), or null to leave the stage's own outcome in place. */
export interface PostEngineResult {
  text: string | null;
  /** Written inside the fenced write that stores the unit's result, so the record and the result commit together. */
  inTx?: (tx: QueueFencedTx) => Promise<void>;
}

/** A step after the engine. It never throws for a provider problem: it keeps the candidate and says why through `inTx`. */
export type PostEngineStep = (input: PostEngineInput) => Promise<PostEngineResult>;

export interface EngineIdentity {
  engineId: string;
  imageDigest: string;
  modelVersion: string;
}

export interface TranslateDeps {
  db: DbClient;
  queue: Queue;
  memo: Memo;
  engine: EngineAdapter;
  /** The upload root. The handlers do not read it: the document the intake persisted is the source of truth. */
  store: FileStore;
  /** Where the output file is written (the result root). */
  resultStore: FileStore;
  deadlines: Deadlines;
  identity: EngineIdentity;
  /** The check of a unit's answer; the real one when absent. */
  check?: AcceptTranslation;
  /** The step that may improve a unit after the engine answered; absent means the engine answer stands as it is. */
  postEngine?: PostEngineStep;
  /** Budget cap of one job in micro-units; the engine is free, so this only has to be a number. */
  capMicros: number;
  /** Share of units that kept their source text above which a job is low confidence. */
  lowConfidenceShare: number;
  /** Test seams, called with the unit id right before and right after the engine call. Production passes nothing. */
  beforeEngineCall?: (unitId: string) => Promise<void> | void;
  afterEngineCall?: (unitId: string) => Promise<void> | void;
}

export type TextSource = 'engine' | 'memo' | 'shared_call' | 'improved';

/** The transaction an item's fenced write hands out. */
export type QueueFencedTx = Parameters<Parameters<Queue['fencedWrite']>[1]>[0];
