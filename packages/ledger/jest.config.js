/** Integration config of the ledger package. It reuses the throwaway PostgreSQL of the database package (prisma generate, container started and stopped by its recorded id). */
const path = require('node:path');

const db = path.resolve(__dirname, '../db');

/** @type {import('jest').Config} */
module.exports = {
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('../testing/swc-options.cjs')] },
  testEnvironment: 'node',
  coverageProvider: 'istanbul',
  roots: ['<rootDir>/src', '<rootDir>/test'],
  testMatch: ['**/*.int.spec.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    '^@document-translator/db$': path.join(db, 'src/index.ts'),
    '^@document-translator/db/errors$': path.join(db, 'src/errors.ts'),
  },
  globalSetup: path.join(db, 'bin/jest-global-setup.js'),
  globalTeardown: path.join(db, 'test/global-teardown.js'),
  testTimeout: 120000,
  clearMocks: true,
};
