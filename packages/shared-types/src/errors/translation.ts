import messages from './translation.messages.json';

export const TRANSLATION_ERROR_CODES = [
  'source_language_required',
  'empty_document',
  'translation_output_failed',
] as const;

export type TranslationErrorCode = (typeof TRANSLATION_ERROR_CODES)[number];

const MESSAGES: Record<TranslationErrorCode, { message: string; next_step: string }> = messages;

export function translationErrorMessage(code: TranslationErrorCode): string {
  return MESSAGES[code].message;
}

export function translationErrorNextStep(code: TranslationErrorCode): string {
  return MESSAGES[code].next_step;
}
