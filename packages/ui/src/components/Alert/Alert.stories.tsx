import type { StoryMeta, Story } from '../../stories/types.ts';

import { Alert } from './Alert.tsx';

const meta: StoryMeta<typeof Alert> = {
  title: 'Components/Alert',
  component: Alert,
};

export default meta;

export const Info: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Alert severity="info" code="QUEUE_WAITING" title="Your document is waiting">
        Translation starts when a worker is free.
      </Alert>
    </div>
  ),
};

export const Success: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Alert severity="success" code="TRANSLATION_READY" title="Translation ready">
        The translated file can be downloaded.
      </Alert>
    </div>
  ),
};

export const Warning: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Alert severity="warning" code="LAYOUT_APPROXIMATE" title="Layout may differ">
        Some formulas were kept as images.
      </Alert>
    </div>
  ),
};

export const Error: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Alert severity="error" code="FILE_TOO_LARGE" title="The file is too large">
        The maximum size is 20 MB.
      </Alert>
    </div>
  ),
};
