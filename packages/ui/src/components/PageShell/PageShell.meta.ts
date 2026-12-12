import type { ComponentMeta } from '../meta.ts';

export const pageShellMeta: ComponentMeta = {
  name: 'PageShell',
  states: ['Default', 'WithActions'],
  pairs: [
    { name: 'page text', fg: 'fg', bg: 'page', kind: 'body' },
    { name: 'brand name', fg: 'fg', bg: 'header', kind: 'body' },
  ],
};
