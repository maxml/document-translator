/** @type {import('jest').Config} */
module.exports = {
  rootDir: '..',
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('../../testing/swc-options.cjs')] },
  // NestJS 12 and the storage package ship ES modules, so node_modules is transformed too.
  transformIgnorePatterns: [],
  coverageProvider: 'istanbul',
  testEnvironment: 'node',
  roots: ['<rootDir>/e2e'],
  testMatch: ['**/run.int.spec.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    '^@document-translator/shared-types$': '<rootDir>/../shared-types/src',
    '^@document-translator/config$': '<rootDir>/../config/src',
    '^@document-translator/storage$': '<rootDir>/src',
  },
  testTimeout: 900000,
  // The run builds an image, starts containers and kills them, so one test file runs at a time.
  maxWorkers: 1,
  clearMocks: true,
};
