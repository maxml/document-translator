/** Database-backed tests of the plans package (the test runner accepts only a file named jest.config.*). @type {import('jest').Config} */
module.exports = {
  rootDir: '..',
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('../../testing/swc-options.cjs')] },
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  testTimeout: 120000,
  clearMocks: true,
  globalSetup: require('node:path').join(__dirname, '../../db/bin/jest-global-setup.js'),
  globalTeardown: require('node:path').join(__dirname, '../../db/test/global-teardown.js'),
  testMatch: ['**/*.int.spec.ts'],
  moduleNameMapper: {
    '^@document-translator/shared-types$': '<rootDir>/../shared-types/src',
    '^@document-translator/plans$': '<rootDir>/src',
    '^@document-translator/config$': '<rootDir>/../config/src',
    '^@document-translator/auth$': '<rootDir>/../auth/src',
    '^@document-translator/db$': '<rootDir>/../db/src',
    '^@document-translator/logger$': '<rootDir>/../logger/src',
  },
};
