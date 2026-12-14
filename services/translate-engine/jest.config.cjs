/**
 * Fast specs of the engine container (everything except *.int.spec.mjs). Run from the repository root:
 * `node_modules/.bin/jest --config services/translate-engine/jest.config.cjs`.
 * @type {import('jest').Config}
 */
module.exports = {
  rootDir: __dirname,
  testEnvironment: 'node',
  testMatch: ['**/*.spec.mjs'],
  testPathIgnorePatterns: ['/node_modules/', '\\.int\\.spec\\.mjs$'],
  moduleFileExtensions: ['mjs', 'js', 'json'],
  transform: {
    '^.+\\.mjs$': ['@swc/jest', { jsc: { target: 'es2022' }, module: { type: 'commonjs' } }],
  },
  testTimeout: 120000,
};
