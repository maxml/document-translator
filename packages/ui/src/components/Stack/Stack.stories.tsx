import type { StoryMeta, Story } from '../../stories/types.ts';

import { Input } from '../Input/Input.tsx';
import { Stack } from './Stack.tsx';

const meta: StoryMeta<typeof Stack> = {
  title: 'Components/Stack',
  component: Stack,
};

export default meta;

export const Column: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Stack>
        <Input label="Email" />
        <Input label="Password" type="password" />
      </Stack>
    </div>
  ),
};

export const Row: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Stack direction="row">
        <Input label="From" />
        <Input label="To" />
      </Stack>
    </div>
  ),
};
