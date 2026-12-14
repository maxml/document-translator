import type { StoryMeta, Story } from '../../stories/types.ts';

import { Text } from './Text.tsx';

const meta: StoryMeta<typeof Text> = {
  title: 'Components/Text',
  component: Text,
};

export default meta;

export const Title: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Text variant="title">Translate a document</Text>
    </div>
  ),
};

export const Body: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Text>Choose a file and the languages.</Text>
    </div>
  ),
};

export const Muted: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Text variant="muted">Leave the source language empty to detect it.</Text>
    </div>
  ),
};

export const Mono: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Text variant="mono">0b1f8f0e-5f1a-4c52-9f3e-6a0d6f1d2c11</Text>
    </div>
  ),
};
