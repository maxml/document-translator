import type { StoryMeta, Story } from '../../stories/types.ts';

import { Dialog } from './Dialog.tsx';
import { Button } from '../Button/Button.tsx';

const meta: StoryMeta<typeof Dialog> = {
  title: 'Components/Dialog',
  component: Dialog,
};

export default meta;

export const Open: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Dialog
        open
        title="Translate this document?"
        onClose={() => undefined}
        actions={
          <>
            <Button variant="secondary">Cancel</Button>
            <Button variant="primary">Translate</Button>
          </>
        }
      >
        The translation takes about a minute.
      </Dialog>
    </div>
  ),
};

export const Destructive: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Dialog
        open
        tone="destructive"
        title="Delete this translation?"
        onClose={() => undefined}
        actions={
          <>
            <Button variant="secondary">Keep</Button>
            <Button variant="primary">Delete</Button>
          </>
        }
      >
        It cannot be restored.
      </Dialog>
    </div>
  ),
};
