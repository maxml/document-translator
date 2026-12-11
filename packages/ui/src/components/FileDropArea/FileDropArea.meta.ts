import type { ComponentMeta } from '../meta.ts';

export const fileDropAreaMeta: ComponentMeta = {
  name: 'FileDropArea',
  states: ['Idle', 'DragOver', 'Selected', 'Disabled'],
  pairs: [
    { name: 'Label', fg: 'fg', bg: 'surface', kind: 'body' },
    { name: 'Hint', fg: 'fg-muted', bg: 'surface', kind: 'body' },
    { name: 'Label while dragging', fg: 'fg', bg: 'overlay', over: 'page', kind: 'body' },
    { name: 'Dashed outline while dragging', fg: 'focus', bg: 'page', kind: 'large' },
  ],
};
