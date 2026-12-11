/* eslint-disable @typescript-eslint/no-require-imports */

// Single place where kit modules are loaded by path for the guard tests.
// Every non-test module under packages/testing/src that a guard test loads must be listed here.
// An unlisted path fails closed: loadSourceModule throws and never loads dynamically.

import { relative, sep } from 'node:path';

const LOADERS: Readonly<Record<string, () => Record<string, unknown>>> = {
  'src/canary/uncalled.ts': () => require('../canary/uncalled') as Record<string, unknown>,
  'src/config.ts': () => require('../config') as Record<string, unknown>,
  'src/factory.ts': () => require('../factory') as Record<string, unknown>,
  'src/global-setup-postgres.ts': () =>
    require('../global-setup-postgres') as Record<string, unknown>,
  'src/global-setup.ts': () => require('../global-setup') as Record<string, unknown>,
  'src/global-teardown.ts': () => require('../global-teardown') as Record<string, unknown>,
  'src/guard.ts': () => require('../guard') as Record<string, unknown>,
  'src/image-refs.ts': () => require('../image-refs') as Record<string, unknown>,
  'src/index.ts': () => require('../index') as Record<string, unknown>,
  'src/jwks.ts': () => require('../jwks') as Record<string, unknown>,
  'src/normalise-image.ts': () => require('../normalise-image') as Record<string, unknown>,
  'src/postgres.ts': () => require('../postgres') as Record<string, unknown>,
  'src/run-containers.ts': () => require('../run-containers') as Record<string, unknown>,
  'src/state.ts': () => require('../state') as Record<string, unknown>,
};

export function loadSourceModule(packageDir: string, file: string): Record<string, unknown> {
  const key = relative(packageDir, file).split(sep).join('/');
  const load = Object.prototype.hasOwnProperty.call(LOADERS, key) ? LOADERS[key] : undefined;
  if (load === undefined) {
    throw new Error(`no literal loader for ${key}: list it in test-support/module-loaders.ts`);
  }
  return load();
}
