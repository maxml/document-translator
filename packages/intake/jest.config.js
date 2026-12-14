/** Integration config of the intake package. It reuses the throwaway PostgreSQL of the database package. */
const path = require('node:path');

const src = (name) => path.resolve(__dirname, '..', name, 'src');

/** @type {import('jest').Config} */
module.exports = {
  transform: { '^.+\\.(t|j|mj)sx?$': ['@swc/jest', require('../testing/swc-options.cjs')] },
  // pg-boss and the storage package ship ES modules: every package goes through the swc transform.
  transformIgnorePatterns: [],
  coverageProvider: 'istanbul',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.spec.ts'],
  moduleFileExtensions: ['ts', 'js', 'mjs', 'json'],
  moduleNameMapper: {
    '^@document-translator/shared-types/errors/(.*)$': path.join(src('shared-types'), 'errors/$1'),
    '^@document-translator/auth$': path.join(src('auth'), 'auth-error.ts'),
    '^@document-translator/db$': path.join(src('db'), 'index.ts'),
    '^@document-translator/config$': path.join(src('config'), 'index.ts'),
    '^@document-translator/ledger$': path.join(src('ledger'), 'index.ts'),
    '^@document-translator/ledger/fencing$': path.join(src('ledger'), 'fencing.ts'),
    '^@document-translator/shared-types$': path.join(src('shared-types'), 'index.ts'),
    '^@document-translator/plans$': path.join(src('plans'), 'index.ts'),
    '^@document-translator/queue$': path.join(src('queue'), 'index.ts'),
    '^@document-translator/storage$': path.join(src('storage'), 'index.ts'),
    '^@document-translator/formats$': path.join(src('formats'), 'index.ts'),
    '^@document-translator/document-model$': path.join(src('document-model'), 'index.ts'),
  },
  globalSetup: path.join(src('db'), '../bin/jest-global-setup.js'),
  globalTeardown: path.join(src('db'), '../test/global-teardown.js'),
  testTimeout: 120000,
  clearMocks: true,
};
