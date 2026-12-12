const path = require('node:path');

/** Unit tests of the formats package. No database, no network. */
/** @type {import('jest').Config} */
module.exports = {
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('../testing/swc-options.cjs')] },
  coverageProvider: 'istanbul',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.spec.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    '^@document-translator/document-model/unchecked$': path.resolve(__dirname, '../document-model/src/unchecked.ts'),
    '^@document-translator/shared-types/errors/(.*)$': path.resolve(__dirname, '../shared-types/src/errors/$1'),
    '^@document-translator/document-model$': path.resolve(__dirname, '../document-model/src/index.ts'),
  },
  testTimeout: 120000,
  clearMocks: true,
};
