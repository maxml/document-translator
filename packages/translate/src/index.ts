// Public surface of the translate package: the three handlers of the translation stage and what they need.
export { handlePrepare } from './prepare';
export { handleUnit } from './unit-stage';
export { handleFinalize } from './finalize';
export { declareTranslateStages, UNIT_STAGE } from './stages';
export { acceptNonEmpty } from './accept';
export type { AcceptResult, AcceptTranslation } from './accept';
export type { EngineIdentity, TextSource, TranslateDeps } from './types';
