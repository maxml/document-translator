/**
 * Fast specs of the engine stand-in (they start the server as a child process, no Docker). Run from the
 * repository root: `node_modules/.bin/jest --config services/engine-stand-in/jest.config.cjs`.
 * @type {import('jest').Config}
 */
module.exports = {
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['**/*.spec.mjs'],
  moduleFileExtensions: ['mjs', 'js', 'json'],
  transform: {
    '^.+\\.mjs$': ['@swc/jest', { jsc: { target: 'es2022' }, module: { type: 'commonjs' } }],
  },
  testTimeout: 30000,
};
