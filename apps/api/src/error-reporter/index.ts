import { applyFieldPolicy, redactValue, serializeError } from '@document-translator/logger';

export interface ErrorReporter {
  report(err: unknown, context?: Record<string, unknown>): void;
}

class ConsoleReporter implements ErrorReporter {
  report(err: unknown, context?: Record<string, unknown>): void {
    // Same channel as before (console.error, `[error-reporter]` prefix), but every
    // value written goes through the logger's own scrub (`redactValue`, the function
    // the logger's final-line scrub calls): a raw error carries request config,
    // headers and tokens as own properties. Fails closed: if the scrub itself
    // throws, nothing of the original is written.
    let safeErr: unknown;
    let safeContext: unknown;
    try {
      // T5: an error is written as {name, code, frames} (message only for an allow-listed
      // AppError subclass; cause / AggregateError members the same way), a thrown non-Error
      // value as `NonError`, never its text. T3: the context is a log record, so a field
      // outside the registry reads `[redacted]`. The scrub stays as the second wall.
      safeErr = redactValue(serializeError(err));
      safeContext = redactValue(applyFieldPolicy(context ?? {}));
    } catch {
      safeErr = 'error dropped: unscrubbable';
      safeContext = {};
    }
    // eslint-disable-next-line no-console
    console.error('[error-reporter]', safeErr, safeContext);
  }
}

// Console is the default so errors are never silently dropped. Swap in a real
// backend (an error-tracking SDK, a log shipper) with setErrorReporter; route
// and bootstrap code only ever call reportError, never a concrete reporter.
let reporter: ErrorReporter = new ConsoleReporter();

export function setErrorReporter(next: ErrorReporter): void {
  reporter = next;
}

export function reportError(err: unknown, context?: Record<string, unknown>): void {
  reporter.report(err, context);
}
