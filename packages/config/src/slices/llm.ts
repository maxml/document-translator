// Local values are for local development only and are public on purpose.
// Never put a real secret or a production value in a local field.
import { defineSlice } from './slice';

export const llmSlice = defineSlice({
  LLM_MODEL: {
    comment: 'Model id the gateway sends to the provider; its price must be in the price table of the llm package',
    parse: (raw: string): string => {
      if (raw.trim() === '') {
        throw new Error('LLM_MODEL must not be blank');
      }
      return raw;
    },
    local: 'gpt-4.1-mini',
  },
  LLM_JOB_CAP_MICROS: {
    comment: 'Cap on the model cost of one job, in integer micro-dollars (1000000 is one dollar); placeholder until the cost report sets it',
    parse: (raw: string): number => {
      const value = Number(raw);
      if (raw.trim() === '' || !Number.isSafeInteger(value) || value < 1) {
        throw new Error('LLM_JOB_CAP_MICROS must be a safe integer of at least 1');
      }
      return value;
    },
    local: '500000',
  },
});
