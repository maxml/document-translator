import { loadDeadlines } from '@document-translator/config';
import { handleFinalize, handlePrepare, handleUnit, uploadBytesOf } from '@document-translator/translate';
import type { HandlerModule } from '@document-translator/queue';
import { translateDeps } from './context';

const deadlines = loadDeadlines(process.env);

/** One unit of one job: the engine through the memo, checked, written in the item's fenced write. */
export const unitHandler: HandlerModule = {
  kind: 'unit',
  deadline: deadlines.unitHandlerDeadlineS,
  handle: (held, signal) => handleUnit(translateDeps(), held, signal),
};

/**
 * One per job: split the stored document and enqueue the unit items in batches. The item names the job only; the
 * deadline grows with the size of the file the job was admitted with, read from its upload row (the largest
 * admissible text file when the job has no upload row).
 */
export const prepareHandler: HandlerModule = {
  kind: 'prepare',
  deadline: async (data) => {
    const bytes = await uploadBytesOf(translateDeps().db, String(data.jobId));
    return deadlines.prepareHandlerDeadlineTextS(bytes ?? deadlines.base.TEXT_FILE_CEILING_BYTES);
  },
  handle: (held) => handlePrepare(translateDeps(), held),
};

/** One per job: write back, store the output, move the job to `succeeded`. */
export const finalizeHandler: HandlerModule = {
  kind: 'finalize',
  deadline: deadlines.fixedHandlerDeadlineS.finalize,
  handle: (held) => handleFinalize(translateDeps(), held),
};
