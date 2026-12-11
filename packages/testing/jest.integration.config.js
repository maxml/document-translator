const { join } = require('node:path');

/**
 * Integration config: only *.integration.(test|spec).ts, against real containers.
 * The package target runs with `--maxWorkers=2` to bound the load. The isolation tests do not
 * depend on it: both clients of each pair run concurrently inside one test file.
 * globalSetup starts Postgres and RabbitMQ once per run and publishes their endpoints to
 * the workers; globalTeardown stops them and removes the run-state directory. Absolute
 * paths (not <rootDir>) so the hooks resolve whatever --rootDir a caller passes.
 * @type {import('jest').Config}
 */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.integration.test.ts', '**/*.integration.spec.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  globalSetup: join(__dirname, 'src/global-setup.ts'),
  globalTeardown: join(__dirname, 'src/global-teardown.ts'),
  // Container start is bounded by STARTUP_TIMEOUT_MS (120 s), strictly below this.
  testTimeout: 180000,
  clearMocks: true,
};
