/** Fast suite: every spec except the integration specs (*.int.spec.ts), which need the real engine image. */
/** @type {import('jest').Config} */
module.exports = {
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('../testing/swc-options.cjs')] },
  coverageProvider: 'istanbul',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.spec.ts'],
  testPathIgnorePatterns: ['/node_modules/', '\\.int\\.spec\\.ts$'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    '^@document-translator/shared-types/errors/(.*)$': '<rootDir>/../shared-types/src/errors/$1',
    '^@document-translator/shared-types$': '<rootDir>/../shared-types/src',
    '^@document-translator/config$': '<rootDir>/../config/src',
  },
  testTimeout: 20000,
  clearMocks: true,
};
