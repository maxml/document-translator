/** @type {import('jest').Config} */
module.exports = {
  rootDir: '..',
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('../../testing/swc-options.cjs')] },
  // NestJS 12 and the storage package ship ES modules, so node_modules is transformed too.
  transformIgnorePatterns: [],
  coverageProvider: 'istanbul',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.int.spec.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    '^@document-translator/shared-types$': '<rootDir>/../shared-types/src',
    '^@document-translator/config$': '<rootDir>/../config/src',
    '^@document-translator/storage$': '<rootDir>/src',
  },
  testTimeout: 120000,
  // These tests use real disks and kill processes, so one test file runs at a time.
  maxWorkers: 1,
  clearMocks: true,
};
