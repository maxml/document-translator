// Public surface of the accepted-translation package: the one door through which a translated text reaches a block.
// The translation stage, the improvement stage, the chat, the PDF bridge and the glossary correction all call
// acceptTranslation and attach only the AcceptedTranslation it returns (attachAccepted). A rejection carries a
// reason code and a {message, next_step}; a rejected text is never stored as a translation.
export { AcceptedTranslation, acceptTranslation, attachAccepted, isAcceptedTranslation } from './accepted-translation';
export type { AcceptInput, AcceptResult, Rejection, TokenDifference } from './accepted-translation';
export { UNCHANGED_SHARE, judgeUnchanged, sameWords, wordsOf, wordsToTranslate } from './unchanged';
export type { Piece, UnchangedVerdict } from './unchanged';
export { judgeLength } from './length-ratio';
export type { LengthVerdict } from './length-ratio';
export { loadThresholds, processThresholds, startThresholds } from './config';
export type { Thresholds } from './config';
export { AcceptedTranslationError, acceptedTranslationMessages } from './errors';
export type { AcceptedTranslationErrorCode, RejectionReason } from './errors';
export { NUMBER_CONVENTIONS } from './tokens';
export type { NumberConvention, TokenClass } from './tokens';
