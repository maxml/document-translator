'use strict';
const { workspaceRoot, isGitWorkTree, snapshot } = require('./guard');

module.exports = async function globalSetup() {
  const root = workspaceRoot();
  global.__WORKSPACE_GUARD__ = isGitWorkTree(root) ? { root, before: snapshot(root) } : null;
};
