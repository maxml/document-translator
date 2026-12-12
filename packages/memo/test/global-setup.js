'use strict';

const path = require('node:path');
const { spawnSync } = require('node:child_process');

// The cleanup command runs as a plain node process and imports the db package by name, which resolves to its
// compiled output. Start the throwaway database (which also generates the Prisma client), then build that output.
module.exports = async function globalSetup(...args) {
  const dbDir = path.resolve(__dirname, '../../db');
  await require(path.join(dbDir, 'bin/jest-global-setup.js'))(...args);
  const result = spawnSync(path.resolve(dbDir, '../../node_modules/.bin/tsc'), ['-p', 'tsconfig.json'], {
    cwd: dbDir,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`building the db package failed (status ${result.status}): ${String(result.stdout || '').slice(-2000)}`);
  }
};
