const base = require('../jest.config.cjs');

/** Integration specs of the engine container: only *.int.spec.mjs; they build and start the real image. */
/** @type {import('jest').Config} */
module.exports = {
  ...base,
  rootDir: '..',
  testMatch: ['**/*.int.spec.mjs'],
  testPathIgnorePatterns: ['/node_modules/'],
  testTimeout: 1800000,
  maxWorkers: 1,
};
