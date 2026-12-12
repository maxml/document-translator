// Installed as the first import of the worker entry. A worker that dies of an unhandled rejection or an uncaught
// exception logs the full error (message and stack) as one JSON line and exits 1. No library decides how the worker
// dies: the OpenAI Agents SDK's tracing registers its own unhandledRejection listener that logs only a redacted
// "Unhandled rejection object" and exits when it is the only listener. Ours is always registered, so it is never
// the only one, and it ends the process itself.

function describe(reason: unknown): { message: string; stack?: string; name?: string } {
  if (reason instanceof Error) {
    return { name: reason.name, message: reason.message, stack: reason.stack };
  }
  let message: string;
  try {
    message = typeof reason === 'string' ? reason : JSON.stringify(reason) ?? String(reason);
  } catch {
    message = String(reason);
  }
  return { message };
}

function die(event: 'unhandled_rejection' | 'uncaught_exception', reason: unknown): void {
  try {
    process.stderr.write(
      JSON.stringify({ time: new Date().toISOString(), level: 'error', event, ...describe(reason) }) + '\n',
    );
  } finally {
    process.exit(1);
  }
}

const INSTALLED = Symbol.for('document-translator.worker.crash-handlers');

export function installCrashHandlers(): void {
  const flagged = process as unknown as Record<symbol, boolean>;
  if (flagged[INSTALLED]) return;
  flagged[INSTALLED] = true;
  process.on('unhandledRejection', (reason) => die('unhandled_rejection', reason));
  process.on('uncaughtException', (error) => die('uncaught_exception', error));
}

installCrashHandlers();
