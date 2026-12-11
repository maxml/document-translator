const { join } = require('node:path');

/**
 * Integration config: only *.integration.(test|spec).ts, against a real Postgres from
 * @document-translator/testing (no service in the workflow, no manual compose).
 * globalSetup starts one Postgres container per run; each test file gets its own database
 * through createIsolatedPostgres(). The kit is mapped to its source (it is never built).
 * Absolute hook paths (not <rootDir>) so they resolve whatever --rootDir a caller passes.
 * @type {import('jest').Config}
 */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.integration.test.ts', '**/*.integration.spec.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    '^@document-translator/testing/postgres$': '<rootDir>/../../packages/testing/src/postgres',
    '^@document-translator/shared-types$': '<rootDir>/../../packages/shared-types/src',
    '^@document-translator/logger$': '<rootDir>/../../packages/logger/src',
    '^@document-translator/auth/custom$': '<rootDir>/../../packages/auth/src/custom',
    '^@document-translator/auth$': '<rootDir>/../../packages/auth/src',
  },
  globalSetup: join(__dirname, '../../packages/testing/src/global-setup-postgres.ts'),
  globalTeardown: join(__dirname, '../../packages/testing/src/global-teardown.ts'),
  // Container start is bounded by the kit's STARTUP_TIMEOUT_MS (120 s), strictly below this.
  testTimeout: 180000,
  clearMocks: true,
};
