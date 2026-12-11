import type { PlanLimits } from './types';

export type Ceilings = {
  pageCeiling: number;
  textFileCeilingBytes: number;
};

export class PlanCeilingError extends Error {
  readonly plan: string;
  readonly limit: 'pdf_pages' | 'text_bytes';
  readonly value: number;
  readonly ceiling: number;

  constructor(
    plan: string,
    limit: 'pdf_pages' | 'text_bytes',
    value: number,
    ceiling: number,
  ) {
    super(`plan "${plan}" holds ${limit} ${value}, above the ceiling ${ceiling}`);
    this.name = 'PlanCeilingError';
    this.plan = plan;
    this.limit = limit;
    this.value = value;
    this.ceiling = ceiling;
  }
}

export function assertPlansWithinCeilings(
  plans: ReadonlyArray<{ name: string } & PlanLimits>,
  ceilings: Ceilings,
): void {
  for (const plan of plans) {
    if (plan.maxPdfPages > ceilings.pageCeiling) {
      throw new PlanCeilingError(
        plan.name,
        'pdf_pages',
        plan.maxPdfPages,
        ceilings.pageCeiling,
      );
    }

    if (plan.maxTextBytes > ceilings.textFileCeilingBytes) {
      throw new PlanCeilingError(
        plan.name,
        'text_bytes',
        plan.maxTextBytes,
        ceilings.textFileCeilingBytes,
      );
    }
  }
}
