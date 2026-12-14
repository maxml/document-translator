/** @type {import('jest').Config} */
module.exports = {
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('../testing/swc-options.cjs')] },
  coverageProvider: 'istanbul',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/?(*.)+(spec|test).ts'],
  testPathIgnorePatterns: ['/node_modules/', '\\.int\\.spec\\.ts$'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    '^@document-translator/shared-types$': '<rootDir>/../shared-types/src',
    '^@document-translator/plans$': '<rootDir>/src',
  },
  testTimeout: 60000,
  clearMocks: true,
};
