import { Input } from './Input.tsx';
import type { Story, StoryMeta } from '../../stories/types.ts';

const meta: StoryMeta<typeof Input> = {
  title: 'Components/Input',
  component: Input,
};

export default meta;

export const Default: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Input label="Link to a video" placeholder="https://" />
    </div>
  ),
};

export const Invalid: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Input
        label="Link to a video"
        error="This is not a link."
        defaultValue="video"
      />
    </div>
  ),
};

export const Disabled: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Input label="Link to a video" placeholder="https://" disabled />
    </div>
  ),
};
