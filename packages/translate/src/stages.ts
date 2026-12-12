import { defineStage } from '@document-translator/ledger';
import type { TranslateDeps } from './types';

/** An engine call is free and memoized, so a call whose outcome is unknown is sent again as a new attempt. */
export function declareTranslateStages(): void {
  defineStage({ name: 'engine', onUnknownOutcome: 'resend' });
}

/**
 * The one call the worker makes before it exposes the translation handlers: declares the ledger stages the handlers
 * reserve under and returns the dependencies to hand to the handlers. Repeating it is harmless.
 */
export function registerTranslateStages(deps: TranslateDeps): TranslateDeps {
  declareTranslateStages();
  return deps;
}

/** The stage name written in the data of every unit item. */
export const UNIT_STAGE = 'translate';
