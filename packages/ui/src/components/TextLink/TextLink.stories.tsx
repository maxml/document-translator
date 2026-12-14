import type { StoryMeta, Story } from '../../stories/types.ts';

import { TextLink } from './TextLink.tsx';

const meta: StoryMeta<typeof TextLink> = {
  title: 'Components/TextLink',
  component: TextLink,
};

export default meta;

export const Link: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <TextLink href="/sign-in">Sign in</TextLink>
    </div>
  ),
};

export const Button: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <TextLink href="/output" variant="button">
        Download
      </TextLink>
    </div>
  ),
};
