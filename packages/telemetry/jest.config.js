/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/?(*.)+(spec|test).ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    // Resolve the sibling workspace packages to source so the tests run without a
    // prior build step.
    '^@document-translator/shared-types$': '<rootDir>/../shared-types/src',
    '^@document-translator/logger$': '<rootDir>/../logger/src',
  },
  testTimeout: 60000,
  clearMocks: true,
};
