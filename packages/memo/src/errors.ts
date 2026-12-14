export type MemoErrorCode = 'not_fenced' | 'claim_lost' | 'isolation_not_supported' | 'invalid_request' | 'invalid_config';

export class MemoError extends Error {
  readonly code: MemoErrorCode;

  constructor(code: MemoErrorCode, message: string) {
    super(message);
    this.name = 'MemoError';
    this.code = code;
  }
}

export const memoMessages: Record<MemoErrorCode, { message: string; next_step: string }> = {
  not_fenced: {
    message: 'The entry was not written because the transaction is not a fenced transaction of the queue.',
    next_step: 'Call store inside the fenced write of the queue.',
  },
  claim_lost: {
    message: 'The claim was released or taken over by another caller, so nothing was stored.',
    next_step: 'Treat the answer as not stored and ask the memo again.',
  },
  isolation_not_supported: {
    message: 'Store needs a READ COMMITTED transaction.',
    next_step: 'Run the fenced write at READ COMMITTED.',
  },
  invalid_request: {
    message: 'The memo request or the holder has a missing or non-string field.',
    next_step: 'Pass every request field as a string and the holder as an item id and a retry count.',
  },
  invalid_config: {
    message: 'The memo was created without a positive integer lease or polling interval in milliseconds.',
    next_step: 'Pass both from the deadlines module of the composition root.',
  },
};
