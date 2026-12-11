import {
  planErrorMessage,
  type PlanErrorCode,
} from '@document-translator/shared-types';
import type { AccountLimits } from './types';

export type LimitName =
  | 'pdf_bytes'
  | 'text_bytes'
  | 'pdf_pages'
  | 'translations_at_once';

type RefusalMapping = {
  code: PlanErrorCode;
  value: (limits: AccountLimits) => number;
};

const REFUSALS = new Map<LimitName, RefusalMapping>([
  [
    'pdf_bytes',
    { code: 'pdf_size_limit', value: (limits) => limits.maxPdfBytes },
  ],
  [
    'text_bytes',
    { code: 'text_size_limit', value: (limits) => limits.maxTextBytes },
  ],
  [
    'pdf_pages',
    { code: 'pdf_pages_limit', value: (limits) => limits.maxPdfPages },
  ],
  [
    'translations_at_once',
    {
      code: 'translations_at_once_limit',
      value: (limits) => limits.maxTranslationsAtOnce,
    },
  ],
]);

export class PlanLimitError extends Error {
  readonly code: PlanErrorCode;
  readonly detail: { limit: LimitName; value: number; plan: string };

  constructor(
    code: PlanErrorCode,
    detail: { limit: LimitName; value: number; plan: string },
  ) {
    super(planErrorMessage(code));
    this.name = 'PlanLimitError';
    this.code = code;
    this.detail = detail;
  }
}

export function limitRefusal(
  limit: LimitName,
  limits: AccountLimits,
): PlanLimitError {
  const mapping = REFUSALS.get(limit);
  if (mapping === undefined) {
    throw new TypeError(`Unknown plan limit: ${String(limit)}`);
  }

  return new PlanLimitError(mapping.code, {
    limit,
    value: mapping.value(limits),
    plan: limits.plan,
  });
}
