/** The reader test of the stored document: a real PostgreSQL, started by the global setup of the database package. */
const path = require('node:path');

const db = path.resolve(__dirname, '..', '..', 'db');

/** @type {import('jest').Config} */
module.exports = {
  transform: { '^.+\\.(t|j|mj)sx?$': ['@swc/jest', require('../../testing/swc-options.cjs')] },
  transformIgnorePatterns: [],
  coverageProvider: 'istanbul',
  testEnvironment: 'node',
  rootDir: '..',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.int.spec.ts'],
  moduleFileExtensions: ['ts', 'js', 'mjs', 'json'],
  globalSetup: path.join(db, 'bin/jest-global-setup.js'),
  globalTeardown: path.join(db, 'test/global-teardown.js'),
  testTimeout: 120000,
  clearMocks: true,
};
