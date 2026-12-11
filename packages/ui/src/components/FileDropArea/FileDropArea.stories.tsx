import { FileDropArea } from './FileDropArea.tsx';
import type { Story, StoryMeta } from '../../stories/types.ts';

const meta: StoryMeta<typeof FileDropArea> = {
  title: 'Components/FileDropArea',
  component: FileDropArea,
};

export default meta;

export const Idle: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <FileDropArea
        label="Drop a document here or choose one"
        hint="PDF or Markdown, up to 20 MB"
      />
    </div>
  ),
};

export const DragOver: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <FileDropArea
        label="Drop a document here or choose one"
        hint="PDF or Markdown, up to 20 MB"
        dragOver
      />
    </div>
  ),
};

export const Selected: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <FileDropArea
        label="Drop a document here or choose one"
        file={{ name: 'annual-report.pdf', size: 2411724 }}
      />
    </div>
  ),
};

export const Disabled: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <FileDropArea
        label="Drop a document here or choose one"
        hint="PDF or Markdown, up to 20 MB"
        disabled
      />
    </div>
  ),
};
