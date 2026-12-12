import type { StoryMeta, Story } from '../../stories/types.ts';

import { Button } from '../Button/Button.tsx';
import { Text } from '../Text/Text.tsx';
import { PageShell } from './PageShell.tsx';

const meta: StoryMeta<typeof PageShell> = {
  title: 'Components/PageShell',
  component: PageShell,
};

export default meta;

export const Default: Story = {
  render: () => (
    <PageShell>
      <Text variant="title">Translate a document</Text>
    </PageShell>
  ),
};

export const WithActions: Story = {
  render: () => (
    <PageShell actions={<Button variant="secondary">Sign out</Button>}>
      <Text variant="title">Translate a document</Text>
    </PageShell>
  ),
};
