#!/usr/bin/env node
// Preflight check: make sure git submodule directories were fetched
// before a build tries to use them.
import { readdirSync, statSync } from 'node:fs';

/**
 * A directory is "empty" when it does not exist, is not a directory,
 * or holds no entry other than one named `.git`.
 */
function isEmpty(dir) {
  let stat;
  try {
    stat = statSync(dir);
  } catch {
    return true;
  }
  if (!stat.isDirectory()) return true;
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return true;
  }
  return entries.every((name) => name === '.git');
}

const dirs = process.argv.slice(2);

if (dirs.length === 0) {
  process.stderr.write('usage: node tools/submodules/preflight.mjs <dir> [<dir> ...]\n');
  process.exit(2);
}

const empty = dirs.filter(isEmpty);

if (empty.length > 0) {
  const lines = [];
  for (const dir of empty) {
    lines.push(`preflight: ${dir} is empty: the submodule was not fetched`);
  }
  lines.push('  for a new clone:       git clone --recurse-submodules <repository url>');
  lines.push('  for this clone:        git submodule update --init --recursive');
  process.stderr.write(lines.join('\n') + '\n');
  process.exit(1);
}

process.exit(0);
