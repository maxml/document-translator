import type { ComponentMeta } from '../meta.ts';

export const buttonMeta: ComponentMeta = {
  name: 'Button',
  states: ['Primary', 'Secondary', 'Disabled', 'Loading'],
  pairs: [
    { name: 'Primary label', fg: 'accent-fg', bg: 'accent', kind: 'body' },
    {
      name: 'Secondary label',
      fg: 'fg',
      bg: 'overlay',
      over: 'page',
      kind: 'body',
    },
    { name: 'Focus ring', fg: 'focus', bg: 'page', kind: 'large' },
  ],
};
