import type { TranslateDeps } from '@document-translator/translate';
import { EngineOutageError, outageCodeOf } from '../runtime/outage';
import type { PdfEngineClient } from './client';

// The translation engine is called for a PDF by the bridge, one string at a time, while the handler only sees the end
// of the run. These are the items with a run in progress and whether one of their strings met an engine that was away.
const watched = new Map<string, { away: boolean }>();

// What the engine service says about the document itself or about its own bookkeeping: true whatever the engine did.
const NOT_ABOUT_STRINGS = new Set(['pdf_corrupt', 'pdf_encrypted', 'pdf_scanned', 'pdf_too_many_pages', 'pdf_engine_aborted']);

/** The same engine, with an outage noted for the watched item a call was made for (the request id is the item id). */
export function noteOutages(engine: TranslateDeps['engine']): TranslateDeps['engine'] {
  const translate: TranslateDeps['engine']['translate'] = async (input, signal) => {
    try {
      return await engine.translate(input, signal);
    } catch (error) {
      const entry = watched.get(input.requestId);
      if (entry !== undefined && outageCodeOf(error, signal.aborted) !== null) entry.away = true;
      throw error;
    }
  };
  return Object.create(engine, { translate: { value: translate, enumerable: true } }) as TranslateDeps['engine'];
}

function translationEngineAway(cause: unknown): EngineOutageError {
  return new EngineOutageError('engine_unavailable', 'the translation engine was away during the run; the item is delivered again', { cause });
}

/**
 * Runs one attempt of a PDF item. When a string met an engine that was away, the way the run ended (strings without an
 * answer, no output, the run's own time limit spent on waiting) is the outage and not a verdict on the document: the
 * attempt ends with the outage, and the job is not failed for it.
 */
export async function withOutages(
  itemId: string,
  client: PdfEngineClient,
  signal: AbortSignal,
  attempt: (client: PdfEngineClient) => Promise<void>,
): Promise<void> {
  const entry = { away: false };
  watched.set(itemId, entry);
  try {
    await attempt({
      start: (run, s) => client.start(run, s),
      output: (token, s) => client.output(token, s),
      end: (token) => client.end(token),
      async status(token, s) {
        const status = await client.status(token, s);
        if (status.state === 'failed' && entry.away && !NOT_ABOUT_STRINGS.has(status.code ?? '')) throw translationEngineAway(status.code);
        return status;
      },
    });
  } catch (error) {
    // An error with a code of its own (an outage, a stale attempt, a database timeout) already says what it is.
    const named = typeof (error as { code?: unknown } | null)?.code === 'string';
    if (entry.away && !named && !signal.aborted) throw translationEngineAway(error);
    throw error;
  } finally {
    watched.delete(itemId);
  }
}
