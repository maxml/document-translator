/**
 * End-to-end config: runs the real stack in Docker through the public API. Not part of any unit run.
 * @type {import('jest').Config}
 */
module.exports = {
  rootDir: '..',
  transform: { '^.+\\.(t|j)sx?$': ['@swc/jest', require('../packages/testing/swc-options.cjs')] },
  testEnvironment: 'node',
  roots: ['<rootDir>/e2e'],
  testMatch: ['**/*.e2e.spec.ts'],
  testTimeout: 300000,
  maxWorkers: 1,
};
