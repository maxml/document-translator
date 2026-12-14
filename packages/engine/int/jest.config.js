const base = require('../jest.config.js');

/** Integration suite: only *.int.spec.ts, against the real engine image built from services/translate-engine. */
/** @type {import('jest').Config} */
module.exports = {
  ...base,
  rootDir: '..',
  testMatch: ['**/*.int.spec.ts'],
  testPathIgnorePatterns: ['/node_modules/'],
  // Building the image downloads the language models once; a warm cache makes later runs fast.
  testTimeout: 1800000,
  maxWorkers: 1,
};
