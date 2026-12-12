'use strict';

// Preloaded into the spawned test child (node -r). The child is a plain node process, so a workspace package
// imported by name would resolve through its package manifest to compiled output, which a test run does not
// build. Resolve those names the way jest does: with the moduleNameMapper of the memo jest config, which
// points them at the sources.
const Module = require('node:module');
const path = require('node:path');

const { moduleNameMapper } = require(path.resolve(__dirname, '..', 'jest.config.js'));
const mappings = Object.entries(moduleNameMapper).map(([pattern, target]) => [new RegExp(pattern), target]);

const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function resolveWorkspaceSource(request, ...rest) {
  for (const [pattern, target] of mappings) {
    if (pattern.test(request)) return resolveFilename.call(this, target, ...rest);
  }
  return resolveFilename.call(this, request, ...rest);
};
