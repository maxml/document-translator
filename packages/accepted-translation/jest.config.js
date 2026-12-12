/** Unit tests of the accepted-translation check. No engine, no database, no model. */
/** @type {import('jest').Config} */
module.exports = {
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('../testing/swc-options.cjs')] },
  coverageProvider: 'istanbul',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.spec.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    '^@document-translator/document-model/unchecked$': '<rootDir>/../document-model/src/unchecked.ts',
    '^@document-translator/document-model$': '<rootDir>/../document-model/src',
    '^@document-translator/config$': '<rootDir>/../config/src',
  },
  testTimeout: 60000,
  clearMocks: true,
};
