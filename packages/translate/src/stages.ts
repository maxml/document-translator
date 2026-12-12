import { defineStage } from '@document-translator/ledger';

/** An engine call is free and memoized, so a call whose outcome is unknown is sent again as a new attempt. */
export function declareTranslateStages(): void {
  defineStage({ name: 'engine', onUnknownOutcome: 'resend' });
}

/** The stage name written in the data of every unit item. */
export const UNIT_STAGE = 'translate';
