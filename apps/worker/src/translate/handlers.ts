import { loadDeadlines } from '@document-translator/config';
import { handleFinalize, handlePrepare, handleUnit } from '@document-translator/translate';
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
 * One per job: split the stored document and enqueue the unit items in batches. The deadline grows with the size of
 * the file the job was admitted with; the intake puts that size in the item (`bytes`), so the deadline never waits
 * for the database. An item without a valid size gets the deadline of the largest admissible text file.
 */
export const prepareHandler: HandlerModule = {
  kind: 'prepare',
  deadline: (data) => {
    const bytes = data?.bytes;
    const valid = typeof bytes === 'number' && Number.isInteger(bytes) && bytes >= 0 && bytes <= deadlines.base.TEXT_FILE_CEILING_BYTES;
    return deadlines.prepareHandlerDeadlineTextS(valid ? bytes : deadlines.base.TEXT_FILE_CEILING_BYTES);
  },
  handle: (held) => handlePrepare(translateDeps(), held),
};

/** One per job: write back, store the output, move the job to `succeeded`. */
export const finalizeHandler: HandlerModule = {
  kind: 'finalize',
  deadline: deadlines.fixedHandlerDeadlineS.finalize,
  handle: (held) => handleFinalize(translateDeps(), held),
};
