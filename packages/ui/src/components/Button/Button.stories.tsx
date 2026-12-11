import { Button } from './Button.tsx';
import type { Story, StoryMeta } from '../../stories/types.ts';

const meta: StoryMeta<typeof Button> = {
  title: 'Components/Button',
  component: Button,
};

export default meta;

export const Primary: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Button>Translate</Button>
    </div>
  ),
};

export const Secondary: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Button variant="secondary">Cancel</Button>
    </div>
  ),
};

export const Disabled: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Button disabled>Translate</Button>
    </div>
  ),
};

export const Loading: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Button loading>Translating</Button>
    </div>
  ),
};
