'use strict';

const path = require('node:path');
const Module = require('node:module');

const repo = path.resolve(__dirname, '..', '..', '..');
const workspaceRequest = /^@document-translator\/([^/]+)(\/.*)?$/;
const originalResolve = Module._resolveFilename;

Module._resolveFilename = function resolveWorkspace(request, ...rest) {
  const match = typeof request === 'string' ? workspaceRequest.exec(request) : null;
  const target = match ? path.join(repo, 'packages', match[1], 'src', match[2] || '') : request;
  return originalResolve.call(this, target, ...rest);
};
