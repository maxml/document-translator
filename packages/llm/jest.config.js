/** Integration config of the llm package: the throwaway PostgreSQL of the db package, and the shared setup that installs the network guard. */
const path = require('node:path');

const src = (name, file = 'index.ts') => path.resolve(__dirname, '..', name, 'src', file);

/** @type {import('jest').Config} */
module.exports = {
  transform: { '^.+\\.(t|j|mj)sx?$': ['@swc/jest', require('../testing/swc-options.cjs')] },
  transformIgnorePatterns: [], coverageProvider: 'istanbul', testEnvironment: 'node', clearMocks: true, testTimeout: 120000,
  roots: ['<rootDir>/src', '<rootDir>/test'], testMatch: ['**/*.spec.ts'], moduleFileExtensions: ['ts', 'js', 'mjs', 'json'],
  moduleNameMapper: {
    '^@document-translator/db$': src('db'), '^@document-translator/db/errors$': src('db', 'errors.ts'),
    '^@document-translator/config$': src('config'), '^@document-translator/ledger$': src('ledger'),
    '^@document-translator/ledger/fencing$': src('ledger', 'fencing.ts'), '^@document-translator/queue$': src('queue'),
    '^@document-translator/llm$': src('llm'),
  },
  setupFilesAfterEnv: [path.join(__dirname, 'test/setup.ts')],
  globalSetup: path.resolve(__dirname, '../db/bin/jest-global-setup.js'),
  globalTeardown: path.resolve(__dirname, '../db/test/global-teardown.js'),
};
