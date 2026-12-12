import { makeFencedTx } from '../../../../packages/ledger/src/testing.mjs';

export async function handle(held, signal, db) {
  return db.$transaction((tx) => makeFencedTx(tx));
}
