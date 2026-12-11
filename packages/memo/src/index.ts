// Public surface of the memo package: the only names other packages may import.
export { createMemo } from './memo';
export type { Claim, Holder, LookupResult, Memo } from './memo';
export { MEMO_KEY_SCHEMA_VERSION, memoKey } from './key';
export type { MemoRequest } from './key';
export { MemoError } from './errors';
export type { MemoErrorCode } from './errors';
