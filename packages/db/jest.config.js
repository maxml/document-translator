/** Integration config of the database package. The URLs of the database come from the environment (test/helpers/env.ts). */
/** @type {import('jest').Config} */
module.exports = {
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('../testing/swc-options.cjs')] },
  testEnvironment: 'node',
  coverageProvider: 'istanbul',
  roots: ['<rootDir>/src', '<rootDir>/test'],
  testMatch: ['**/*.int.spec.ts', '**/*.spec.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  globalSetup: require('node:path').join(__dirname, 'bin/jest-global-setup.js'),
  globalTeardown: require('node:path').join(__dirname, 'test/global-teardown.js'),
  testTimeout: 120000,
  clearMocks: true,
};
