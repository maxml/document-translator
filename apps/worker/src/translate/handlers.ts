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

/** One per job: parse, split, store the document and enqueue the unit items in batches. The data names the input size. */
export const prepareHandler: HandlerModule = {
  kind: 'prepare',
  deadline: (data) => deadlines.prepareHandlerDeadlineTextS(typeof data.bytes === 'number' ? data.bytes : 0),
  handle: (held) => handlePrepare(translateDeps(), held),
};

/** One per job: write back, store the output, move the job to `succeeded`. */
export const finalizeHandler: HandlerModule = {
  kind: 'finalize',
  deadline: deadlines.fixedHandlerDeadlineS.finalize,
  handle: (held) => handleFinalize(translateDeps(), held),
};
