'use strict';

const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Generate the Prisma client first, then start the throwaway database.
module.exports = async function globalSetup(...args) {
  const packageDir = path.resolve(__dirname, '..');
  const result = spawnSync(path.join(packageDir, 'node_modules/.bin/prisma'), ['generate'], {
    cwd: packageDir,
    encoding: 'utf8',
    // Do not pass a real database URL to the generator
    env: { ...process.env, DATABASE_URL: '' },
  });
  if (result.status !== 0) {
    throw new Error(`prisma generate failed (status ${result.status}): ${String(result.stderr || '').slice(-2000)}`);
  }
  return require('../test/global-setup.js')(...args);
};
