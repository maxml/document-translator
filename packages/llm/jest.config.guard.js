/** Config of the child runs of the network guard spec: no database, the same shared setup, only the guard fixtures. */
const base = require('./jest.config.js');

/** @type {import('jest').Config} */
module.exports = {
  ...base,
  globalSetup: undefined,
  globalTeardown: undefined,
  rootDir: __dirname,
  roots: ['<rootDir>/test/fixtures'],
  testMatch: ['**/*.fixture.ts'],
};
