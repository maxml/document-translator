// Testing entry of the ledger package: the one constructor of a FencedTx outside the queue package.
// The queue package's fenced-write function (DT-021) replaces it for every package built after the queue.
import { markFenced } from './fenced';
import type { FencedTx, TxLike } from './fenced';

export function makeFencedTx(tx: TxLike): FencedTx {
  return markFenced(tx);
}
