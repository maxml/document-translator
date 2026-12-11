const { join } = require('node:path');

/**
 * Unit config: the Docker-free tests of this package (guard, jwks, state, images, ...).
 * Container-backed files are named *.integration.test.ts and run only through
 * jest.integration.config.js (`nx run testing:test:integration`).
 * globalSetup and globalTeardown use absolute paths so they resolve whatever --rootDir a caller
 * passes; so does setupFilesAfterEnv, through require.resolve of a string literal (resolved
 * against this file's directory; a generator guard checks the specifier of every setup entry).
 * @type {import('jest').Config}
 */
module.exports = {
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('./swc-options.cjs')] },
  coverageProvider: 'istanbul',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/?(*.)+(spec|test).ts'],
  testPathIgnorePatterns: ['/node_modules/', '\\.integration\\.(test|spec)\\.ts$'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  testTimeout: 60000,
  clearMocks: true,
  // Runtime invariant: a test never writes into the git workspace and leaves it unchanged
  // (see workspace-guard/guard.js; off only where the project is not a git work tree).
  globalSetup: join(__dirname, 'workspace-guard/global-setup.js'),
  globalTeardown: join(__dirname, 'workspace-guard/global-teardown.js'),
  setupFilesAfterEnv: [require.resolve('./workspace-guard/setup-after-env.js')],
};
