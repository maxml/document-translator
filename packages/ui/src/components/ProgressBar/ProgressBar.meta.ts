import type { ComponentMeta } from '../meta.ts';

export const progressBarMeta: ComponentMeta = {
  name: 'ProgressBar',
  states: ['Empty', 'InProgress', 'Complete', 'Failed'],
  pairs: [
    { name: 'Label', fg: 'fg', bg: 'page', kind: 'body' },
    { name: 'Percentage', fg: 'fg-muted', bg: 'page', kind: 'body' },
    { name: 'Failure text', fg: 'danger-fg', bg: 'page', kind: 'body' },
    { name: 'Active fill', fg: 'accent', bg: 'overlay', over: 'page', kind: 'large' },
    { name: 'Complete fill', fg: 'success', bg: 'overlay', over: 'page', kind: 'large' },
    { name: 'Failed fill', fg: 'danger-fg', bg: 'overlay', over: 'page', kind: 'large' },
  ],
};
