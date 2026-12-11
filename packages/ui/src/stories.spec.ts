import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { componentMetas } from './components/registry.ts';
import * as ui from './index.ts';
import { expectBecause } from './test-support.ts';

type StoryModule = { default: { title: string; component: unknown } } & Record<string, unknown>;

// Every story file of the package, keyed by the path under src/components.
const componentsDir = join(__dirname, 'components');
const storyModules: Record<string, StoryModule> = {};
for (const entry of readdirSync(componentsDir, { withFileTypes: true })) {
  const file = join(componentsDir, entry.name, `${entry.name}.stories.tsx`);
  if (entry.isDirectory() && existsSync(file)) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    storyModules[`./components/${entry.name}/${entry.name}.stories.tsx`] = require(
      file,
    ) as StoryModule;
  }
}

const baseComponents = [
  'Button',
  'Input',
  'Select',
  'FileDropArea',
  'ProgressBar',
  'Alert',
  'Table',
  'Dialog',
];

// A component is a capitalised function the package entry point exports.
const exportedComponents = Object.entries(ui)
  .filter(([name, value]) => typeof value === 'function' && /^[A-Z]/.test(name))
  .map(([name]) => name)
  .sort();

describe('stories', () => {
  it('the package exports the base components of the brief', () => {
    for (const name of baseComponents) {
      expectBecause(exportedComponents, `${name} is not exported`).toContain(name);
    }
  });

  it('every exported component has a story', () => {
    for (const name of exportedComponents) {
      const module = storyModules[`./components/${name}/${name}.stories.tsx`];
      expectBecause(
        module,
        `${name} has no story file at src/components/${name}/${name}.stories.tsx`,
      ).toBeDefined();
      expectBecause(
        module?.default.component,
        `${name}: the story file does not name the component`,
      ).toBe((ui as Record<string, unknown>)[name]);
    }
  });

  it('every exported component is registered with its states and its contrast pairs', () => {
    const registered = componentMetas.map((meta) => meta.name).sort();
    expect(registered).toEqual(exportedComponents);
  });

  it('every component has a story in each state it declares, and no story for a state it does not', () => {
    for (const meta of componentMetas) {
      expectBecause(meta.states.length, `${meta.name} declares no state`).toBeGreaterThan(0);
      const module = storyModules[`./components/${meta.name}/${meta.name}.stories.tsx`] as Record<
        string,
        unknown
      >;
      const stories = Object.keys(module)
        .filter((key) => key !== 'default')
        .sort();
      expectBecause(stories, `${meta.name}: stories and declared states differ`).toEqual(
        [...meta.states].sort(),
      );
    }
  });

  it('the base components declare the states the interface needs', () => {
    const states = (name: string) =>
      componentMetas.find((meta) => meta.name === name)?.states ?? [];
    expect(states('Button')).toEqual(
      expect.arrayContaining(['Primary', 'Secondary', 'Disabled', 'Loading']),
    );
    expect(states('Input')).toEqual(expect.arrayContaining(['Default', 'Invalid', 'Disabled']));
    expect(states('Select')).toEqual(expect.arrayContaining(['Default', 'Invalid', 'Disabled']));
    expect(states('FileDropArea')).toEqual(
      expect.arrayContaining(['Idle', 'DragOver', 'Selected', 'Disabled']),
    );
    expect(states('ProgressBar')).toEqual(
      expect.arrayContaining(['Empty', 'InProgress', 'Complete', 'Failed']),
    );
    expect(states('Alert')).toEqual(
      expect.arrayContaining(['Info', 'Success', 'Warning', 'Error']),
    );
    expect(states('Table')).toEqual(expect.arrayContaining(['Default', 'Empty']));
    expect(states('Dialog')).toEqual(expect.arrayContaining(['Open', 'Destructive']));
  });
});
