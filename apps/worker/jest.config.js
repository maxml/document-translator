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
  // The snapshot of a test run has no workspace links: a package name resolves to its sources.
  moduleNameMapper: {
    '^@document-translator/shared-types/errors/(.*)$': require('node:path').resolve(__dirname, '../../packages/shared-types/src/errors/$1'),
    '^@document-translator/document-model/unchecked$': require('node:path').resolve(__dirname, '../../packages/document-model/src/unchecked.ts'),
    '^@document-translator/([a-z-]+)/([a-z-]+)$': require('node:path').resolve(__dirname, '../../packages/$1/src/$2'),
    '^@document-translator/([a-z-]+)$': require('node:path').resolve(__dirname, '../../packages/$1/src/index.ts'),
  },
  testTimeout: 60000,
  clearMocks: true,
};
