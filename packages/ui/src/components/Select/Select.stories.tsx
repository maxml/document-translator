import { Select } from './Select.tsx';
import type { Story, StoryMeta } from '../../stories/types.ts';

const options = [
  { value: 'uk', label: 'Ukrainian' },
  { value: 'de', label: 'German' },
  { value: 'pl', label: 'Polish' },
];

const meta: StoryMeta<typeof Select> = {
  title: 'Components/Select',
  component: Select,
};

export default meta;

export const Default: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Select label="Target language" options={options} />
    </div>
  ),
};

export const Invalid: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Select
        label="Target language"
        options={options}
        error="Choose a language."
      />
    </div>
  ),
};

export const Disabled: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Select label="Target language" options={options} disabled />
    </div>
  ),
};
