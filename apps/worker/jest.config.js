/** @type {import('jest').Config} */
module.exports = {
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('../../packages/testing/swc-options.cjs')] },
  // NestJS 12 ships ES modules. The packages are compiled to CommonJS like the sources, so the run
  // does not depend on a Node flag; with --experimental-vm-modules the result is the same.
  transformIgnorePatterns: ['/node_modules/(?!.*@nestjs[+/])'],
  coverageProvider: 'istanbul',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/?(*.)+(spec|test).ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  testTimeout: 60000,
  clearMocks: true,
};
