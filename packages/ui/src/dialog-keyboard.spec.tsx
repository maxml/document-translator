import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const packageRoot = join(__dirname, '..');

// The scenario runs in its own process: jsdom is an ES module graph that this package's jest
// runtime cannot load, while plain node can.
function runScenario(): { openAfterClick: number; openAfterEscape: number } {
  const result = spawnSync(
    process.execPath,
    ['-r', '@swc-node/register', join(__dirname, 'dialog-keyboard.scenario.cjs')],
    {
      cwd: packageRoot,
      encoding: 'utf8',
      env: { ...process.env, SWC_NODE_PROJECT: join(packageRoot, 'tsconfig.json') },
    },
  );
  if (result.status !== 0) throw new Error(`scenario did not run: ${result.stderr}`);
  return JSON.parse(result.stdout.trim().split('\n').pop() as string);
}

describe('Dialog from the keyboard', () => {
  it('a dialog opened from its trigger closes on Escape', () => {
    const seen = runScenario();
    expect(seen.openAfterClick).toBe(1);
    // aria-modal promises a modal dialog; with the focus left on the trigger the Escape never reaches it
    expect(seen.openAfterEscape).toBe(0);
  });
});
