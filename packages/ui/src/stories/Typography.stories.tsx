import type { Story, StoryMeta } from './types.ts';

function Specimen({ text }: { text: string }) {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <div className="text-label text-fg-muted">Regular 400</div>
        <p className="font-regular text-body">{text}</p>
      </div>
      <div className="space-y-1">
        <div className="text-label text-fg-muted">Medium 500</div>
        <p className="font-medium text-body">{text}</p>
      </div>
      <div className="space-y-1">
        <div className="text-label text-fg-muted">Semibold 600</div>
        <p className="font-semibold text-body">{text}</p>
      </div>
    </div>
  );
}

const meta: StoryMeta<typeof Specimen> = {
  title: 'Foundations/Typography',
  component: Specimen,
};

export default meta;

export const Weights: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <Specimen text="The quick brown fox jumps over the lazy dog 0123456789" />
    </div>
  ),
};

export const Scale: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <div className="space-y-4">
        <p className="text-label">Translate</p>
        <p className="text-body">Translate</p>
        <p className="text-h2">Translate</p>
        <p className="text-h1">Translate</p>
      </div>
    </div>
  ),
};

export const Ukrainian: Story = {
  render: () => (
    <div className="bg-page p-6 text-fg font-body">
      <div className="space-y-8">
        <Specimen text="абвгґдеєжзиіїйклмнопрстуфхцчшщьюя" />
        <Specimen text="АБВГҐДЕЄЖЗИІЇЙКЛМНОПРСТУФХЦЧШЩЬЮЯ" />
        <Specimen text="Щасливої дороги! Переклад документа готовий." />
      </div>
    </div>
  ),
};
