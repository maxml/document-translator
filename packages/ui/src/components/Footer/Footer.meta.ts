import type { ComponentMeta } from '../meta.ts';

export const footerMeta: ComponentMeta = {
  name: 'Footer',
  states: ['Default'],
  pairs: [
    { name: 'notice', fg: 'fg-muted', bg: 'header', kind: 'body' },
  ],
};
