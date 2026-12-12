import type { ComponentMeta } from '../meta.ts';

export const rootDocumentMeta: ComponentMeta = {
  name: 'RootDocument',
  states: ['Default'],
  pairs: [{ name: 'page text', fg: 'fg', bg: 'page', kind: 'body' }],
};
