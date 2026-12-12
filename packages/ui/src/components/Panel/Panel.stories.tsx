import type { StoryMeta, Story } from '../../stories/types.ts';

import { Panel } from './Panel.tsx';

const meta: StoryMeta<typeof Panel> = {
  title: 'Components/Panel',
  component: Panel,
};

export default meta;

export const Default: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Panel>The translation is ready.</Panel>
    </div>
  ),
};

export const Titled: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Panel title="Result">The translation is ready.</Panel>
    </div>
  ),
};
