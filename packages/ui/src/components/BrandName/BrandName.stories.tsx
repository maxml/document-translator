import type { StoryMeta, Story } from '../../stories/types.ts';

import { BrandName } from './BrandName.tsx';

const meta: StoryMeta<typeof BrandName> = {
  title: 'Components/BrandName',
  component: BrandName,
};

export default meta;

export const Default: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <BrandName />
    </div>
  ),
};
