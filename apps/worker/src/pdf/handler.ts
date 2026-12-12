// Registered by the generated barrel (convention "worker-handlers"); the work is in ./run.ts.
import { loadDeadlines, pdfSlice, readSlice } from '@document-translator/config';
import type { HandlerModule } from '@document-translator/queue';
import { translateDeps } from '../translate/context';
import { createPdfEngineClient } from './client';
import type { PdfEngineClient } from './client';
import { withOutages } from './outage';
import { handlePdfRun } from './run';

const deadlines = loadDeadlines(process.env);

let client: PdfEngineClient | undefined;

/** The engine service client; tests replace it. */
export function setPdfEngineClient(next: PdfEngineClient | undefined): void {
  client = next;
}

function pdfClient(): PdfEngineClient {
  client ??= createPdfEngineClient(readSlice(pdfSlice, process.env).PDF_ENGINE_URL);
  return client;
}

/**
 * The deadline follows the page count. The intake does not know it (only the engine service reads the PDF), so an item
 * names it only when it does; without it the deadline is the one of the largest admissible document. The run itself is
 * ended by the engine service at the deadline of its real page count, whatever this one is.
 */
export const kind = 'pdf-run';
export const deadline = (data: { pages?: unknown } | undefined): number => {
  const pages = data?.pages;
  const valid = typeof pages === 'number' && Number.isInteger(pages) && pages >= 1 && pages <= deadlines.base.PAGE_CEILING;
  return deadlines.pdfRunHandlerDeadlineS(valid ? pages : deadlines.base.PAGE_CEILING);
};
export const handle: HandlerModule['handle'] = (held, signal) =>
  withOutages(held.itemId, pdfClient(), signal, (engine) => handlePdfRun(translateDeps(), engine, held, signal));
