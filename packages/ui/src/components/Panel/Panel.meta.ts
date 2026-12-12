import type { ComponentMeta } from '../meta.ts';

export const panelMeta: ComponentMeta = {
  name: 'Panel',
  states: ['Default', 'Titled'],
  pairs: [{ name: 'title', fg: 'fg', bg: 'surface', kind: 'body' }],
};
