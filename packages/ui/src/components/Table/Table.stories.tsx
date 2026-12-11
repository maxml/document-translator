import type { StoryMeta, Story } from '../../stories/types.ts';
import type { ReactNode } from 'react';

import { Table } from './Table.tsx';

const meta: StoryMeta<typeof Table> = {
  title: 'Components/Table',
  component: Table,
};

export default meta;

const columns = [
  { key: 'name', header: 'Document' },
  { key: 'state', header: 'State' },
  { key: 'language', header: 'Language' },
];

const rows: Record<string, ReactNode>[] = [
  { name: 'annual-report.pdf', state: 'Done', language: 'Ukrainian' },
  { name: 'notes.md', state: 'In progress', language: 'German' },
  { name: 'talk-video', state: 'Failed', language: 'Polish' },
];

export const Default: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Table
        caption="Recent translations"
        columns={columns}
        rows={rows}
        emptyText="No translations yet."
      />
    </div>
  ),
};

export const Empty: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Table
        caption="Recent translations"
        columns={columns}
        rows={[]}
        emptyText="No translations yet."
      />
    </div>
  ),
};
