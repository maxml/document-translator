import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

// Temporary: typechecks the API project; deleted before the report.
test('apps/api typechecks', () => {
  const root = resolve(__dirname, '../../..');
  const result = spawnSync(process.execPath, [require.resolve('typescript/bin/tsc', { paths: [resolve(root, 'apps/api')] }), '--noEmit', '-p', 'apps/api/tsconfig.json'], { cwd: root, encoding: 'utf8' });
  expect((result.stdout + result.stderr).slice(0, 6000)).toBe('');
  expect(result.status).toBe(0);
}, 170000);
