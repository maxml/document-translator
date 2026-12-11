// The api's allow-listed error base (T5, specs/j-v2.md). The class lives in
// `@document-translator/logger`, which decides what an error line may carry, so the allow-list is
// by the identity of ONE class. A subclass declares a fixed `code` and a fixed, non-interpolated
// message; only such a class has its message written to a log line.
export { AppError } from '@document-translator/logger';
