import type { TranslateDeps } from '@document-translator/translate';
import { EngineOutageError, outageOf } from '../runtime/outage';
import { AloneGate } from '../translate/alone';
import type { PdfEngineClient } from './client';

// The translation engine is called for a PDF by the bridge, one string at a time, while the handler only sees the end
// of the run. These are the items with a run in progress, whether one of their strings met an engine that was away, and
// whether the engine was lost on one of them.
interface Watched { away: boolean; lost: boolean }
const watched = new Map<string, Watched>();

// What the engine service says about the document itself or about its own bookkeeping: true whatever the engine did.
const NOT_ABOUT_STRINGS = new Set(['pdf_corrupt', 'pdf_encrypted', 'pdf_scanned', 'pdf_too_many_pages', 'pdf_engine_aborted']);

/**
 * The same engine, with every outage noted for the watched item a call was made for (the request id is the item id). An
 * engine that was lost on a text in company of other texts is not blamed on it: that text is asked for alone next time.
 */
export function noteOutages(engine: TranslateDeps['engine']): TranslateDeps['engine'] {
  const gate = new AloneGate();
  const translate: TranslateDeps['engine']['translate'] = async (input, signal) => {
    try {
      return await gate.run(
        JSON.stringify([input.source, input.target, input.text]),
        signal,
        () => engine.translate(input, signal),
        (error) => outageOf(error, signal.aborted)?.lost === true,
        (error, alone) => { (error as { lostAtWork?: boolean }).lostAtWork = alone; },
      );
    } catch (error) {
      const entry = watched.get(input.requestId);
      const outage = outageOf(error, signal.aborted);
      if (entry !== undefined && outage !== null) {
        entry.away = true;
        if (outage.lost) entry.lost = true;
      }
      throw error;
    }
  };
  return Object.create(engine, { translate: { value: translate, enumerable: true } }) as TranslateDeps['engine'];
}

function translationEngineAway(entry: Watched, cause: unknown): EngineOutageError {
  return new EngineOutageError('engine_unavailable', 'the translation engine was away during the run; the item is delivered again', { cause, lostAtWork: entry.lost });
}

/**
 * Runs one attempt of a PDF item. When a string met an engine that was away, the way the run ended (strings without an
 * answer, no output, the run's own time limit spent on waiting) is the outage and not a verdict on the document: the
 * attempt ends with the outage, and the job is not failed for it. A PDF engine that had accepted the run and then
 * cannot be reached, or no longer knows the run, was lost while it worked on this document.
 */
export async function withOutages(
  itemId: string,
  client: PdfEngineClient,
  signal: AbortSignal,
  attempt: (client: PdfEngineClient) => Promise<void>,
): Promise<void> {
  const entry: Watched = { away: false, lost: false };
  watched.set(itemId, entry);
  // Only a run the service accepted is ever asked about, so an outage met here is a loss at work.
  const working = async <T>(answer: Promise<T>): Promise<T> => {
    try {
      return await answer;
    } catch (error) {
      if (error instanceof EngineOutageError) error.lostAtWork = true;
      throw error;
    }
  };
  try {
    await attempt({
      start: (run, s) => client.start(run, s),
      output: (token, s) => working(client.output(token, s)),
      end: (token) => client.end(token),
      async status(token, s) {
        const status = await working(client.status(token, s));
        if (status.state === 'failed' && entry.away && !NOT_ABOUT_STRINGS.has(status.code ?? '')) throw translationEngineAway(entry, status.code);
        return status;
      },
    });
  } catch (error) {
    // An error with a code of its own (an outage, a stale attempt, a database timeout) already says what it is.
    const named = typeof (error as { code?: unknown } | null)?.code === 'string';
    if (entry.away && !named && !signal.aborted) throw translationEngineAway(entry, error);
    throw error;
  } finally {
    watched.delete(itemId);
  }
}
