// Testing entry of the queue package: a FencedTx over a plain transaction, for the tests of other packages.
// The build check refuses an import of this file from any file that is not a test.
import { markFenced } from '@document-translator/ledger/fencing';
import type { TxLike } from '@document-translator/ledger';
import type { QueueFencedTx } from './src/types';

export function makeFencedTx(tx: TxLike): QueueFencedTx {
  return markFenced(tx) as QueueFencedTx;
}
