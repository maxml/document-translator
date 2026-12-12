import messages from './plans.messages.json';

export const PLAN_ERROR_CODES = [
  'pdf_size_limit',
  'text_size_limit',
  'pdf_pages_limit',
  'translations_at_once_limit',
] as const;

export type PlanErrorCode = (typeof PLAN_ERROR_CODES)[number];

const MESSAGES: Record<PlanErrorCode, { message: string; next_step: string }> = messages;

export function planErrorMessage(code: PlanErrorCode): string {
  return MESSAGES[code].message;
}

export function planErrorNextStep(code: PlanErrorCode): string {
  return MESSAGES[code].next_step;
}
