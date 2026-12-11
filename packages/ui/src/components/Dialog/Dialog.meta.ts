import type { ComponentMeta } from '../meta.ts';

export const dialogMeta: ComponentMeta = {
  name: 'Dialog',
  states: ['Open', 'Destructive'],
  pairs: [
    { name: 'title', fg: 'fg', bg: 'surface', kind: 'body' },
    { name: 'destructive title', fg: 'danger-fg', bg: 'surface', kind: 'body' },
    { name: 'body', fg: 'fg-muted', bg: 'surface', kind: 'body' },
    { name: 'destructive panel border', fg: 'danger', bg: 'surface', kind: 'large' },
  ],
};
