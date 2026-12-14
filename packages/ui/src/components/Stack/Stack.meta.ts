import type { ComponentMeta } from '../meta.ts';

export const stackMeta: ComponentMeta = {
  name: 'Stack',
  states: ['Column', 'Row'],
  pairs: [{ name: 'content', fg: 'fg', bg: 'page', kind: 'body' }],
};
