/**
 * The scripts under tools/ are plain ES modules tested as they are: no transform, native ESM, run with
 * `node --experimental-vm-modules node_modules/.bin/jest --config tools/jest.config.cjs`.
 * Submodule directories under tools/ are never searched.
 * @type {import('jest').Config}
 */
module.exports = {
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['**/*.spec.mjs'],
  testPathIgnorePatterns: ['/node_modules/', '/archify/'],
  transform: {},
  testTimeout: 60000,
};
