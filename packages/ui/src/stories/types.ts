import type { ReactElement } from 'react';

export interface StoryMeta<T = unknown> {
  title: string;
  component: T;
  tags?: string[];
}

export interface Story {
  render: () => ReactElement;
  parameters?: Record<string, unknown>;
}
