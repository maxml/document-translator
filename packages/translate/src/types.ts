import type { Deadlines } from '@document-translator/config';
import type { DbClient } from '@document-translator/db';
import type { EngineAdapter } from '@document-translator/engine';
import type { FileStore } from '@document-translator/storage';
import type { Memo } from '@document-translator/memo';
import type { Queue } from '@document-translator/queue';
import type { AcceptTranslation } from './accept';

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
  /** Where the output file is written (the result root); the input store when absent. */
  resultStore?: FileStore;
  deadlines: Deadlines;
  identity: EngineIdentity;
  /** The check of a unit's answer; the real one when absent. */
  check?: AcceptTranslation;
  /** Budget cap of one job in micro-units; the engine is free, so this only has to be a number. */
  capMicros: number;
  /** Share of units that kept their source text above which a job is low confidence. */
  lowConfidenceShare: number;
  /** Test seams, called with the unit id right before and right after the engine call. Production passes nothing. */
  beforeEngineCall?: (unitId: string) => Promise<void> | void;
  afterEngineCall?: (unitId: string) => Promise<void> | void;
}

export type TextSource = 'engine' | 'memo' | 'shared_call';

/** The transaction an item's fenced write hands out. */
export type QueueFencedTx = Parameters<Parameters<Queue['fencedWrite']>[1]>[0];
