import type { StoryMeta, Story } from '../../stories/types.ts';

import { ProgressBar } from './ProgressBar.tsx';

const meta: StoryMeta<typeof ProgressBar> = {
  title: 'Components/ProgressBar',
  component: ProgressBar,
};

export default meta;

export const Empty: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <ProgressBar label="Translating" value={0} />
    </div>
  ),
};

export const InProgress: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <ProgressBar label="Translating" value={40} />
    </div>
  ),
};

export const Complete: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <ProgressBar label="Translating" value={100} status="complete" />
    </div>
  ),
};

export const Failed: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <ProgressBar label="Translating" value={62} status="failed" />
    </div>
  ),
};
