/**
 * Runs the adapter contract test of the engine package (adapter.int.spec.ts) against the stand-in container.
 * The test file is the one the real engine is checked with; only the module that starts the engine is swapped.
 * Run from the repository root: `node_modules/.bin/jest --config services/engine-stand-in/contract/jest.config.cjs`.
 * @type {import('jest').Config}
 */
module.exports = {
  rootDir: '../../..',
  testEnvironment: 'node',
  roots: ['<rootDir>/packages/engine/src'],
  testMatch: ['**/adapter.int.spec.ts'],
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('../../../packages/testing/swc-options.cjs')] },
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    '^\\./testing/real-engine$': '<rootDir>/services/engine-stand-in/contract/engine.cjs',
    '^@document-translator/shared-types$': '<rootDir>/packages/shared-types/src',
    '^@document-translator/config$': '<rootDir>/packages/config/src',
  },
  testTimeout: 60000,
};
