import type { StoryMeta, Story } from '../../stories/types.ts';

import { RootDocument } from './RootDocument.tsx';

const meta: StoryMeta<typeof RootDocument> = {
  title: 'Components/RootDocument',
  component: RootDocument,
};

export default meta;

// The component renders the html element, which a story frame already has; the story shows its contract.
export const Default: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <code>{'<RootDocument lang="en">{children}</RootDocument>'}</code>
    </div>
  ),
};
