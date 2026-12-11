// Testing entry of the queue package: a FencedTx over a plain transaction, for the tests of other packages.
// The build check refuses an import of this file from any file that is not a test.
import { markFenced } from '@document-translator/ledger/fencing';
import type { FencedTx, TxLike } from '@document-translator/ledger';

export function makeFencedTx(tx: TxLike): FencedTx {
  return markFenced(tx);
}
