import type { ComponentMeta } from '../meta.ts';

export const selectMeta: ComponentMeta = {
  name: 'Select',
  states: ['Default', 'Invalid', 'Disabled'],
  pairs: [
    { name: 'Label', fg: 'fg-muted', bg: 'page', kind: 'body' },
    { name: 'Value', fg: 'fg', bg: 'surface', kind: 'body' },
    { name: 'Placeholder', fg: 'fg-muted', bg: 'surface', kind: 'body' },
    { name: 'Error message', fg: 'danger-fg', bg: 'page', kind: 'body' },
    { name: 'Focus ring', fg: 'focus', bg: 'page', kind: 'large' },
  ],
};
