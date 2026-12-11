import type { StoryMeta, Story } from '../../stories/types.ts';

import { Footer } from './Footer.tsx';

const meta: StoryMeta<typeof Footer> = {
  title: 'Components/Footer',
  component: Footer,
};

export default meta;

export const Default: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Footer />
    </div>
  ),
};
