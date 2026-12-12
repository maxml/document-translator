/** Integration config of the queue package. It reuses the throwaway PostgreSQL of the database package (prisma generate, container started and stopped by its recorded id). */
const path = require('node:path');

const src = (name) => path.resolve(__dirname, '..', name, 'src');

/** @type {import('jest').Config} */
module.exports = {
  transform: { '^.+\\.(t|j|mj)sx?$': ['@swc/jest', require('../testing/swc-options.cjs')] },
  // pg-boss and some of its dependencies (serialize-error, ...) are ES-module-only: every package goes through the swc transform.
  transformIgnorePatterns: [],
  coverageProvider: 'istanbul',
  testEnvironment: 'node',
  roots: ['<rootDir>/src', '<rootDir>/test'],
  testMatch: ['**/*.spec.ts'],
  moduleFileExtensions: ['ts', 'js', 'mjs', 'json'],
  moduleNameMapper: {
    '^@document-translator/db$': path.join(src('db'), 'index.ts'),
    '^@document-translator/db/errors$': path.join(src('db'), 'errors.ts'),
    '^@document-translator/config$': path.join(src('config'), 'index.ts'),
    '^@document-translator/ledger/fencing$': path.join(src('ledger'), 'fencing.ts'),
    '^@document-translator/ledger$': path.join(src('ledger'), 'index.ts'),
    '^@document-translator/shared-types$': path.join(src('shared-types'), 'index.ts'),
    '^@document-translator/plans$': path.join(src('plans'), 'index.ts'),
    '^@document-translator/queue$': path.join(src('queue'), 'index.ts'),
    '^@document-translator/queue/liveness$': path.join(src('queue'), 'liveness/index.ts'),
    '^@document-translator/shared-types/errors/(.*)$': path.join(src('shared-types'), 'errors/$1'),
    '^@document-translator/document-model/unchecked$': path.join(src('document-model'), 'unchecked.ts'),
    // The worker main file (loaded by the discovery test) imports the translation stage and what it needs.
    '^@document-translator/accepted-translation$': path.join(src('accepted-translation'), 'index.ts'),
    '^@document-translator/document-model/unchecked$': path.join(src('document-model'), 'unchecked.ts'),
    '^@document-translator/document-model$': path.join(src('document-model'), 'index.ts'),
    '^@document-translator/engine$': path.join(src('engine'), 'index.ts'),
    '^@document-translator/formats$': path.join(src('formats'), 'index.ts'),
    '^@document-translator/llm$': path.join(src('llm'), 'index.ts'),
    '^@document-translator/memo$': path.join(src('memo'), 'index.ts'),
    '^@document-translator/storage$': path.join(src('storage'), 'index.ts'),
    '^@document-translator/translate$': path.join(src('translate'), 'index.ts'),
    '^@document-translator/units$': path.join(src('units'), 'index.ts'),
  },
  globalSetup: path.join(src('db'), '../bin/jest-global-setup.js'),
  globalTeardown: path.join(src('db'), '../test/global-teardown.js'),
  testTimeout: 120000,
  clearMocks: true,
};
