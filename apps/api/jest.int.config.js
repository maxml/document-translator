/** @type {import('jest').Config} */
module.exports = {
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('../../packages/testing/swc-options.cjs')] },
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  testTimeout: 120000,
  clearMocks: true,
  globalSetup: require('node:path').join(__dirname, '../../packages/db/bin/jest-global-setup.js'),
  globalTeardown: require('node:path').join(__dirname, '../../packages/db/test/global-teardown.js'),
  testMatch: ['**/*.int.spec.ts', '**/auth/guard-coverage.spec.ts', '**/auth/route-table.spec.ts'],
  transformIgnorePatterns: [],
  moduleNameMapper: {
    '^@document-translator/shared-types$': '<rootDir>/../../packages/shared-types/src',
    '^@document-translator/logger$': '<rootDir>/../../packages/logger/src',
    '^@document-translator/telemetry/nest$': '<rootDir>/../../packages/telemetry/src/nest',
    '^@document-translator/telemetry/register$': '<rootDir>/../../packages/telemetry/src/register',
    '^@document-translator/telemetry$': '<rootDir>/../../packages/telemetry/src',
    '^@document-translator/db/errors$': '<rootDir>/../../packages/db/src/errors',
    '^@document-translator/db$': '<rootDir>/../../packages/db/src',
    '^@document-translator/auth/custom$': '<rootDir>/../../packages/auth/src/custom',
    '^@document-translator/auth$': '<rootDir>/../../packages/auth/src',
  },
};
