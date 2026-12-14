// Preload for child processes: resolve workspace packages to their sources, so no package needs a build first.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const packages = path.resolve(__dirname, '../../../../../packages');
const original = Module._resolveFilename;

Module._resolveFilename = function resolve(request, ...rest) {
  const match = /^@document-translator\/([^/]+)(?:\/(.+))?$/.exec(request);
  if (match) {
    const base = path.join(packages, match[1], 'src');
    const sub = match[2];
    const candidates = sub
      ? [path.join(base, sub + '.ts'), path.join(base, sub, 'index.ts'), path.join(base, sub)]
      : [path.join(base, 'index.ts')];
    const hit = candidates.find((file) => fs.existsSync(file));
    if (hit) return hit;
  }
  return original.call(this, request, ...rest);
};
