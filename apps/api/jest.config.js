/**
 * Unit config: Docker-free, so `pnpm test` needs no running service. Database-backed files are named
 * *.integration.(test|spec).ts (jest.integration.config.js) or *.int.spec.ts (int/jest.config.js); both run
 * only through `nx run api:test:integration`.
 * @type {import('jest').Config}
 */
module.exports = {
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('../../packages/testing/swc-options.cjs')] },
  // NestJS 12 and some of its dependencies ship ES modules. Every package is compiled to CommonJS
  // like the sources, so the run does not depend on a Node flag.
  transformIgnorePatterns: [],
  coverageProvider: 'istanbul',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/__tests__/**/*.test.ts', '**/?(*.)+(spec|test).ts'],
  testPathIgnorePatterns: [
    '/node_modules/',
    '\\.integration\\.(test|spec)\\.ts$',
    '\\.int\\.spec\\.ts$',
    '/src/auth/[^/]*\\.spec\\.ts$',
  ],
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    '^@document-translator/shared-types$': '<rootDir>/../../packages/shared-types/src',
    '^@document-translator/logger$': '<rootDir>/../../packages/logger/src',
    '^@document-translator/telemetry/nest$': '<rootDir>/../../packages/telemetry/src/nest',
    '^@document-translator/telemetry/register$': '<rootDir>/../../packages/telemetry/src/register',
    '^@document-translator/telemetry$': '<rootDir>/../../packages/telemetry/src',
    '^@document-translator/db/errors$': '<rootDir>/../../packages/db/src/errors',
    '^@document-translator/storage$': '<rootDir>/../../packages/storage/src',
    '^@document-translator/db$': '<rootDir>/../../packages/db/src',
    '^@document-translator/plans$': '<rootDir>/../../packages/plans/src',
    '^@document-translator/config$': '<rootDir>/../../packages/config/src',
    '^@document-translator/auth/custom$': '<rootDir>/../../packages/auth/src/custom',
    '^@document-translator/auth$': '<rootDir>/../../packages/auth/src',
  },
  testTimeout: 60000,
  clearMocks: true,
};
