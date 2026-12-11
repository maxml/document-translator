import type { ComponentMeta } from '../meta.ts';

export const tableMeta: ComponentMeta = {
  name: 'Table',
  states: ['Default', 'Empty'],
  pairs: [
    { name: 'cell', fg: 'fg', bg: 'page', kind: 'body' },
    { name: 'header', fg: 'fg-muted', bg: 'page', kind: 'body' },
    { name: 'caption', fg: 'fg-muted', bg: 'page', kind: 'body' },
    { name: 'empty text', fg: 'fg-muted', bg: 'page', kind: 'body' },
  ],
};
