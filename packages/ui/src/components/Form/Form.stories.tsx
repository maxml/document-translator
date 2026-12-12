import type { StoryMeta, Story } from '../../stories/types.ts';

import { Button } from '../Button/Button.tsx';
import { Input } from '../Input/Input.tsx';
import { Form } from './Form.tsx';

const meta: StoryMeta<typeof Form> = {
  title: 'Components/Form',
  component: Form,
};

export default meta;

export const Default: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Form>
        <Input label="Email" type="email" />
        <Input label="Password" type="password" />
        <Button type="submit">Sign in</Button>
      </Form>
    </div>
  ),
};
