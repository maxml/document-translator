/** The live smoke of the improvement agent. It is never part of a normal run: the default config only looks under src, and the smoke refuses to start without LIVE_SMOKE=1 and a key. */
const base = require('./jest.config.js');

module.exports = {
  ...base,
  roots: ['<rootDir>/live'],
  testMatch: ['**/*.live.ts'],
  testTimeout: 300000,
};
