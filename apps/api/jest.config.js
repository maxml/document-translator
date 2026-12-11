/**
 * Unit config: Docker-free. Container-backed files are named *.integration.(test|spec).ts and
 * run only through jest.integration.config.js (`nx run api:test:integration`).
 * @type {import('jest').Config}
 */
module.exports = {
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('../../packages/testing/swc-options.cjs')] },
  // NestJS 12 ships ES modules. The packages are compiled to CommonJS like the sources, so the run
  // does not depend on a Node flag; with --experimental-vm-modules the result is the same.
  transformIgnorePatterns: ['/node_modules/(?!.*@nestjs[+/])'],
  coverageProvider: 'istanbul',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/__tests__/**/*.test.ts', '**/?(*.)+(spec|test).ts'],
  testPathIgnorePatterns: ['/node_modules/', '\\.integration\\.(test|spec)\\.ts$'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  moduleNameMapper: {
    '^@document-translator/shared-types$': '<rootDir>/../../packages/shared-types/src',
    '^@document-translator/logger$': '<rootDir>/../../packages/logger/src',
    '^@document-translator/telemetry/nest$': '<rootDir>/../../packages/telemetry/src/nest',
    '^@document-translator/telemetry/register$': '<rootDir>/../../packages/telemetry/src/register',
    '^@document-translator/telemetry$': '<rootDir>/../../packages/telemetry/src',
    '^@document-translator/auth/custom$': '<rootDir>/../../packages/auth/src/custom',
    '^@document-translator/auth$': '<rootDir>/../../packages/auth/src',
  },
  testTimeout: 60000,
  clearMocks: true,
};
