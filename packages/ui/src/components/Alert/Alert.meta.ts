import type { ComponentMeta } from '../meta.ts';

export const alertMeta: ComponentMeta = {
  name: 'Alert',
  states: ['Info', 'Success', 'Warning', 'Error'],
  pairs: [
    { name: 'Info title', fg: 'info', bg: 'surface', kind: 'body' },
    { name: 'Success title', fg: 'success', bg: 'surface', kind: 'body' },
    { name: 'Warning title', fg: 'warning', bg: 'surface', kind: 'body' },
    { name: 'Error title', fg: 'danger-fg', bg: 'surface', kind: 'body' },
    { name: 'Message', fg: 'fg-muted', bg: 'surface', kind: 'body' },
    { name: 'Code', fg: 'fg-muted', bg: 'surface', kind: 'body' },
  ],
};
