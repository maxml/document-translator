import type { ComponentMeta } from '../meta.ts';

export const textLinkMeta: ComponentMeta = {
  name: 'TextLink',
  states: ['Link', 'Button'],
  pairs: [
    { name: 'link', fg: 'fg', bg: 'page', kind: 'body' },
    { name: 'button label', fg: 'accent-fg', bg: 'accent', kind: 'body' },
    { name: 'focus ring', fg: 'focus', bg: 'page', kind: 'large' },
  ],
};
