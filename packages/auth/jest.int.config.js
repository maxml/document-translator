/** @type {import('jest').Config} */
module.exports = {
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('../testing/swc-options.cjs')] },
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  testTimeout: 120000,
  clearMocks: true,
  globalSetup: require('node:path').join(__dirname, '../../packages/db/bin/jest-global-setup.js'),
  globalTeardown: require('node:path').join(__dirname, '../../packages/db/test/global-teardown.js'),
  testMatch: ['**/*.int.spec.ts'],
  moduleNameMapper: {
    '^@document-translator/shared-types$': '<rootDir>/../shared-types/src',
  },
};
