// Thresholds of the accepted-translation check (DT-058). They are defined here once; the check reads them
// and nothing else holds a copy. A value that is missing, not a number or outside its range stops the start
// with the name of the variable. There is no local default: `example` only fills the development template
// (.env.example) that the compose services load; the reader ignores it.
//
// UNVERIFIED working values: the research record (docs/research/unit-size, record 0019) measured the
// output-to-input length ratio of passing rows between 0.77 and 1.27 and of failing rows up to 1.64, and
// proposes an absolute floor of 0.6 and ceiling of 1.6. The numbers-and-identifiers check is the main guard;
// the ratio only catches fragments and runaway repetition that keep every digit.
import { defineSlice } from './slice';

function numberInRange(name: string, min: number, max: number, integer: boolean): (raw: string) => number {
  return (raw) => {
    const value = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(value) || (integer && !Number.isInteger(value)) || value < min || value > max) {
      throw new Error(`Invalid ${name} "${raw}": expected ${integer ? 'an integer' : 'a number'} from ${min} to ${max}`);
    }
    return value;
  };
}

export const translateSlice = defineSlice({
  LENGTH_RATIO_MIN_INPUT_CHARS: {
    comment:
      'Input length in characters from which the output length ratio is judged; shorter inputs are never judged by ratio (integer from 1 to 100000). Unverified working value.',
    parse: numberInRange('LENGTH_RATIO_MIN_INPUT_CHARS', 1, 100000, true),
    example: '40',
  },
  LENGTH_RATIO_FLOOR: {
    comment:
      'Lowest accepted ratio of output length to input length for an input over the minimum size (number above 0 and up to 1). Unverified working value.',
    parse: numberInRange('LENGTH_RATIO_FLOOR', 0.01, 1, false),
    example: '0.6',
  },
  LENGTH_RATIO_CEILING: {
    comment:
      'Highest accepted ratio of output length to input length for an input over the minimum size (number from 1 to 20). Unverified working value.',
    parse: numberInRange('LENGTH_RATIO_CEILING', 1, 20, false),
    example: '1.6',
  },
  LOW_CONFIDENCE_SHARE: {
    comment:
      'Share of blocks of one document that may be flagged as low confidence before the run reports the document as poorly translated (number from 0 to 1). Unverified working value.',
    parse: numberInRange('LOW_CONFIDENCE_SHARE', 0, 1, false),
    example: '0.2',
  },
});
