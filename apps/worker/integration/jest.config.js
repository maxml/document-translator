/** Integration config of the worker app: a throwaway PostgreSQL (the database package starts it) and real child processes. */
const path = require('node:path');

const db = path.resolve(__dirname, '../../../packages/db');
const queue = path.resolve(__dirname, '../../../packages/queue');

/** @type {import('jest').Config} */
module.exports = {
  rootDir: path.resolve(__dirname, '..'),
  transform: { '^.+\\.(t|j|mj)sx?$': ['@swc/jest', require('../../../packages/testing/swc-options.cjs')] },
  transformIgnorePatterns: [],
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.int.spec.ts'],
  moduleFileExtensions: ['ts', 'js', 'mjs', 'json'],
  // The snapshot of a test run has no workspace links: a package name resolves to its sources.
  moduleNameMapper: {
    '^pg-boss$': require.resolve('pg-boss', { paths: [queue] }),
    '^@document-translator/shared-types/errors/(.*)$': path.resolve(__dirname, '../../../packages/shared-types/src/errors/$1'),
    '^@document-translator/llm/testing$': path.resolve(__dirname, '../../../packages/llm/testing.ts'),
    '^@document-translator/([a-z-]+)/([a-z-]+)$': path.resolve(__dirname, '../../../packages/$1/src/$2'),
    '^@document-translator/([a-z-]+)$': path.resolve(__dirname, '../../../packages/$1/src/index.ts'),
  },
  globalSetup: path.join(db, 'bin/jest-global-setup.js'),
  globalTeardown: path.join(db, 'test/global-teardown.js'),
  maxWorkers: 3,
  testTimeout: 120000,
  clearMocks: true,
};
