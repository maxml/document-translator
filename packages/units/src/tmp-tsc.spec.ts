import { spawnSync } from 'node:child_process';
import path from 'node:path';

it('typechecks the translate package', () => {
  const root = path.resolve(__dirname, '../../..');
  const r = spawnSync(path.join(root, 'node_modules/.bin/tsc'), ['-p', 'packages/translate/tsconfig.json', '--noEmit'], { cwd: root, encoding: 'utf8' });
  process.stdout.write(String(r.stdout).slice(0, 6000));
  expect(r.status).toBe(0);
});
