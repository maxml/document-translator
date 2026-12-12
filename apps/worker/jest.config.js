/** @type {import('jest').Config} */
module.exports = {
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('../../packages/testing/swc-options.cjs')] },
  // NestJS 12 and some of its dependencies ship ES modules. Every package is compiled to CommonJS
  // like the sources, so the run does not depend on a Node flag.
  transformIgnorePatterns: [],
  coverageProvider: 'istanbul',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/?(*.)+(spec|test).ts'],
  testPathIgnorePatterns: ['/node_modules/', '\\.int\\.spec\\.ts$'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  testTimeout: 60000,
  clearMocks: true,
};
