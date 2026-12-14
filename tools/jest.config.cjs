/**
 * The specs under tools/ are ES modules that start the scripts they test as child processes. They are
 * compiled to CommonJS by @swc/jest so that no Node flag is needed, and they find the repository from
 * the working directory: run them from the repository root,
 * `jest --config tools/jest.config.cjs` (the `test:tools` script).
 * Submodule directories under tools/ are never searched.
 * @type {import('jest').Config}
 */
module.exports = {
  rootDir: __dirname,
  // The suite of the screen prototype's check sits next to the check, under docs/design/prototype.
  roots: [__dirname, require('node:path').join(__dirname, '../docs/design/prototype')],
  testEnvironment: 'node',
  testMatch: ['**/*.spec.mjs'],
  testPathIgnorePatterns: ['/node_modules/', '/archify/'],
  moduleFileExtensions: ['mjs', 'js', 'json'],
  transform: {
    '^.+\\.mjs$': ['@swc/jest', { jsc: { target: 'es2022' }, module: { type: 'commonjs' } }],
  },
  coverageProvider: 'istanbul',
  testTimeout: 60000,
};
