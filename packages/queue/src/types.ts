import type { DbClient, Prisma } from '@document-translator/db';
import type { Deadlines } from '@document-translator/config';
import type { FencedTx, TxLike } from '@document-translator/ledger';

export type { FencedTx, TxLike } from '@document-translator/ledger';

// A private member is dropped by an object spread, so a spread copy of a fenced transaction is not a QueueFencedTx.
declare class Fence {
  private readonly fence: true;
}
export type QueueFencedTx = FencedTx & Fence;

/** Prisma interactive transaction client. */
export type Tx = Prisma.TransactionClient;

/** An attempt held by a worker. */
export type HeldAttempt = {
  itemId: string;
  kind: string;
  retryCount: number;
  data: Record<string, unknown>;
};

export type HandlerModule = {
  kind: string;
  /** Deadline in seconds. A function reads the item's data only: it never waits for the database or anything else. */
  deadline: number | ((data: any) => number);
  handle(held: HeldAttempt, signal: AbortSignal): Promise<void> | void;
};

export type HandlerEntry = {
  id: string;
  path: string;
  module: HandlerModule;
};

export type QueueItem = {
  kind: string;
  data: Record<string, unknown>;
};

export type EnqueueResult = {
  created: boolean;
  itemId: string | null;
};

export type CompleteResult = {
  finalizeEnqueued: boolean;
};

export type QueueOptions = {
  db: DbClient;
  databaseUrl: string;
  handlers: readonly HandlerEntry[];
  deadlines?: Deadlines;
};

export interface Queue {
  start(options?: { work?: boolean }): Promise<void>;
  stop(): Promise<void>;
  fetch(kind: string): Promise<HeldAttempt | null>;
  enqueue(tx: TxLike, item: QueueItem): Promise<EnqueueResult>;
  complete(fenced: QueueFencedTx, held: HeldAttempt): Promise<CompleteResult>;
  fencedWrite<T>(held: HeldAttempt, fn: (tx: QueueFencedTx) => Promise<T>, options: { rows: number }): Promise<T>;
}
