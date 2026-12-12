/** Config of the improve package. Its integration specs reuse the throwaway PostgreSQL of the database package and the translation test environment. Tests use a scripted fake provider only. */
const path = require('node:path');

const src = (name, file = 'index.ts') => path.resolve(__dirname, '..', name, 'src', file);

/** @type {import('jest').Config} */
module.exports = {
  transform: { '^.+\\.(t|j|mj)sx?$': ['@swc/jest', require('../testing/swc-options.cjs')] },
  transformIgnorePatterns: [],
  coverageProvider: 'istanbul',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.spec.ts'],
  moduleFileExtensions: ['ts', 'js', 'mjs', 'json'],
  moduleNameMapper: {
    '^@document-translator/shared-types/errors/(.*)$': path.resolve(__dirname, '../shared-types/src/errors/$1'),
    '^@document-translator/db$': src('db'),
    '^@document-translator/db/errors$': src('db', 'errors.ts'),
    '^@document-translator/accepted-translation$': src('accepted-translation'),
    '^@document-translator/config$': src('config'),
    '^@document-translator/document-model/unchecked$': src('document-model', 'unchecked.ts'),
    '^@document-translator/document-model$': src('document-model'),
    '^@document-translator/engine$': src('engine'),
    '^@document-translator/formats$': src('formats'),
    '^@document-translator/ledger/fencing$': src('ledger', 'fencing.ts'),
    '^@document-translator/ledger$': src('ledger'),
    '^@document-translator/llm/testing$': path.resolve(__dirname, '../llm/testing.ts'),
    '^@document-translator/llm$': src('llm'),
    '^@document-translator/memo$': src('memo'),
    // The worker start-up spec loads the worker's own sources, which import these.
    '^@document-translator/auth$': src('auth'),
    '^@document-translator/improve$': src('improve'),
    '^@document-translator/intake$': src('intake'),
    '^@document-translator/plans$': src('plans'),
    '^@document-translator/queue/liveness$': src('queue', 'liveness/index.ts'),
    '^@document-translator/queue$': src('queue'),
    '^@document-translator/shared-types$': src('shared-types'),
    '^@document-translator/storage$': src('storage'),
    '^@document-translator/translate$': src('translate'),
    '^@document-translator/units$': src('units'),
  },
  globalSetup: path.resolve(__dirname, '../db/bin/jest-global-setup.js'),
  globalTeardown: path.resolve(__dirname, '../db/test/global-teardown.js'),
  testTimeout: 120000,
  clearMocks: true,
};
