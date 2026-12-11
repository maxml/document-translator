export interface TxLike {
  $queryRaw(strings: TemplateStringsArray, ...values: unknown[]): Promise<any>;
  $executeRaw(strings: TemplateStringsArray, ...values: unknown[]): Promise<any>;
}

declare const fencedBrand: unique symbol;

export type FencedTx = TxLike & { readonly [fencedBrand]: true };

export type LedgerErrorCode = 'unknown_stage' | 'budget_exceeded' | 'not_reserved' | 'job_not_found' | 'invalid_input' | 'not_fenced' | 'isolation_not_supported';

export class LedgerError extends Error {
  readonly code: LedgerErrorCode;
  constructor(code: LedgerErrorCode, message: string) {
    super(message);
    this.name = 'LedgerError';
    this.code = code;
  }
}

const fencedObjects = new WeakSet<object>();

export function markFenced(tx: TxLike): FencedTx {
  if (typeof tx !== 'object' || tx === null) {
    throw new LedgerError('invalid_input', 'markFenced requires a transaction object');
  }
  fencedObjects.add(tx);
  return tx as FencedTx;
}

export function isFenced(tx: unknown): tx is FencedTx {
  return typeof tx === 'object' && tx !== null && fencedObjects.has(tx);
}
