#!/usr/bin/env node
// Product check: no Prisma library error code literals outside packages/db.
// Usage: product-check.mjs [<root> | --root <root>]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';

const SKIP_DIRS = new Set(['node_modules', 'dist', '.next', 'generated', 'coverage']);
const EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts']);
// Quoted library code: 'P2002', "P2010" or `P2034`
const CODE_LITERAL = /(['"`])(P\d{4})\1/;

// Root from no argument, one positional path, or --root <path>
function parseRoot(argv) {
  if (argv.length === 0) return process.cwd();
  if (argv.length === 1 && argv[0] !== '--root') return argv[0];
  if (argv.length === 2 && argv[0] === '--root') return argv[1];
  return null;
}

const given = parseRoot(process.argv.slice(2));
if (given === null) {
  console.error('usage: product-check.mjs [<root> | --root <root>]');
  process.exit(2);
}
const root = resolve(given);
if (!existsSync(root) || !statSync(root).isDirectory()) {
  console.error(`db-errors: root does not exist: ${root}`);
  process.exit(2);
}

const dbDir = join(root, 'packages', 'db');

// Collect source files, skipping excluded directories
function walk(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || full === dbDir) continue;
      walk(full, out);
    } else if (entry.isFile() && EXTENSIONS.has(extname(entry.name))) {
      out.push(full);
    }
  }
}

const files = [];
for (const top of ['apps', 'packages']) {
  const dir = join(root, top);
  if (existsSync(dir) && statSync(dir).isDirectory()) walk(dir, files);
}

const rel = (file) => relative(root, file).split('\\').join('/');
const sorted = files.map((file) => ({ file, name: rel(file) }))
  .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

let violations = 0;
for (const { file, name } of sorted) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, index) => {
    const match = CODE_LITERAL.exec(line);
    if (!match) return;
    violations += 1;
    console.error(`${name}:${index + 1}: library error code literal ${match[2]}, use the functions of the database package`);
  });
}

if (violations > 0) process.exit(1);
console.log('db-errors: ok');
