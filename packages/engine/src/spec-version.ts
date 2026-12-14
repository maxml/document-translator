import { EngineError } from './errors';
import { assertSignal } from './http';

/**
 * The software version of the engine, read once and kept while the engine serves the same model set (`modelSet`).
 *
 * `GET /spec` must not be asked for every translation: LibreTranslate 1.10.0 wraps the document it answers with in one
 * more layer on every call, so each call costs a process about three times the call before (0.06 s for the sixth,
 * 51 s for the twelfth), and a few more hold the process for good. The image is pinned by digest, so the version does
 * not change under a running adapter.
 *
 * Callers that come while a read is under way wait for that read. It has a signal of its own, so a caller that leaves
 * does not end it for the others; the client's timeout bounds it. A failed read is not kept.
 */
export function createSpecVersion(
  read: (signal: AbortSignal) => Promise<string>,
): (modelSet: string, signal: AbortSignal) => Promise<string> {
  let known: { modelSet: string; version: Promise<string> } | undefined;

  const start = (modelSet: string): Promise<string> => {
    const entry = { modelSet, version: read(new AbortController().signal) };
    known = entry;
    entry.version.catch(() => {
      if (known === entry) known = undefined;
    });
    return entry.version;
  };

  return (modelSet, signal) => {
    assertSignal(signal);
    const version = known?.modelSet === modelSet ? known.version : start(modelSet);
    return new Promise<string>((resolve, reject) => {
      const onAbort = (): void => reject(new EngineError('aborted', 'The request was aborted'));
      signal.addEventListener('abort', onAbort, { once: true });
      void version.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
  };
}
