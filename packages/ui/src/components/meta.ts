import type { ContrastPair } from '../contrast.ts';

export interface ComponentMeta {
  name: string;
  states: readonly string[];
  pairs: readonly ContrastPair[];
}
