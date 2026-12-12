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
  moduleNameMapper: { '^pg-boss$': require.resolve('pg-boss', { paths: [queue] }) },
  globalSetup: path.join(db, 'bin/jest-global-setup.js'),
  globalTeardown: path.join(db, 'test/global-teardown.js'),
  maxWorkers: 3,
  testTimeout: 120000,
  clearMocks: true,
};
