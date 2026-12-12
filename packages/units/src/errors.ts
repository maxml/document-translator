export type UnitsErrorCode =
  | 'unit_too_long'
  | 'limit_above_hard_maximum'
  | 'limit_too_small'
  | 'invalid_unit'
  | 'placeholder_mismatch'
  | 'missing_unit_result';

export class UnitsError extends Error {
  readonly code: UnitsErrorCode;
  readonly next_step: string;

  constructor(code: UnitsErrorCode, detail?: string) {
    const entry = unitsMessages[code];
    super(detail ? `${entry.message} (${detail})` : entry.message);
    this.name = 'UnitsError';
    this.code = code;
    this.next_step = entry.next_step;
  }
}

export const unitsMessages: Record<UnitsErrorCode, { message: string; next_step: string }> = {
  unit_too_long: {
    message: 'The text for the engine is longer than the hard maximum of a translation unit.',
    next_step: 'Cut the text into smaller units with splitDocument; the hard maximum is the UNIT_MAX_CHARS setting.',
  },
  limit_above_hard_maximum: {
    message: 'The requested unit size is above the hard maximum.',
    next_step: 'Ask for a size at or below UNIT_MAX_CHARS, or leave the size out to use it.',
  },
  limit_too_small: {
    message: 'The unit size is too small to hold one placeholder for a protected span.',
    next_step: 'Raise the unit size; the setting UNIT_MAX_CHARS has a floor for this reason.',
  },
  invalid_unit: {
    message: 'The parts given for a unit do not fit together.',
    next_step: 'Build units with splitDocument.',
  },
  placeholder_mismatch: {
    message: 'The translation lost, repeated or invented a placeholder of a protected span.',
    next_step: 'Treat the unit as failed: translate it again or keep its source text.',
  },
  missing_unit_result: {
    message: 'A unit of the block has no translation to join.',
    next_step: 'Translate every unit of a block before joining the block.',
  },
};
