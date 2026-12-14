/** Unit tests of the translation units. No engine and no database. */
const path = require('node:path');

const src = (name) => path.resolve(__dirname, '..', name, 'src');

/** @type {import('jest').Config} */
module.exports = {
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('../testing/swc-options.cjs')] },
  coverageProvider: 'istanbul',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.spec.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    '^@document-translator/config$': path.join(src('config'), 'index.ts'),
    '^@document-translator/document-model$': path.join(src('document-model'), 'index.ts'),
  },
  testTimeout: 60000,
  clearMocks: true,
};
