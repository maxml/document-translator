'use strict';
const { assertUnchanged } = require('./guard');

module.exports = async function globalTeardown() {
  const guard = global.__WORKSPACE_GUARD__;
  if (guard === undefined) throw new Error('workspace guard: global setup did not run');
  if (guard === null) return; // not a git work tree: nothing to compare
  assertUnchanged(guard.root, guard.before);
};
