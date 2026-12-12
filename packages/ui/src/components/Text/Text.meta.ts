import type { ComponentMeta } from '../meta.ts';

export const textMeta: ComponentMeta = {
  name: 'Text',
  states: ['Title', 'Body', 'Muted', 'Mono'],
  pairs: [
    { name: 'title', fg: 'fg', bg: 'page', kind: 'large' },
    { name: 'body', fg: 'fg', bg: 'page', kind: 'body' },
    { name: 'muted', fg: 'fg-muted', bg: 'page', kind: 'body' },
  ],
};
