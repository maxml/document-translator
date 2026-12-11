#!/usr/bin/env node
// Checks that the Footprint line of README.md matches the latest footprint record.
// Usage: node tools/footprint/readme-check.mjs [--root <dir>]
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const LINE = /^Footprint: peak memory (\d+) MB, disk (\d+) MB, first build (\d+) s, measured on (.+)\.$/m;
const NUMBERS = ['peak_memory_mb', 'disk_mb', 'first_build_seconds'];

function fail(message) {
  process.stderr.write(`footprint: ${message}\n`);
  process.exitCode = 1;
}

function readText(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

function main() {
  let root = process.cwd();
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--root' && args[i + 1] !== undefined) root = args[++i];
    else if (args[i].startsWith('--root=')) root = args[i].slice('--root='.length);
  }

  // The latest record is the last file in name order (the names are UTC timestamps).
  let names = [];
  try {
    names = readdirSync(join(root, 'docs', 'evidence', 'footprint'))
      .filter((name) => name.endsWith('.json'))
      .sort();
  } catch {
    names = [];
  }
  if (names.length === 0) return fail('no record under docs/evidence/footprint');
  const latest = names[names.length - 1];
  const shown = `docs/evidence/footprint/${latest}`;

  let record = {};
  try {
    record = JSON.parse(readText(join(root, 'docs', 'evidence', 'footprint', latest)));
  } catch {
    record = {};
  }
  if (typeof record.machine !== 'string' || record.machine === '') {
    return fail(`${shown}: machine is missing or not a number`);
  }
  for (const field of NUMBERS) {
    if (typeof record[field] !== 'number' || !Number.isFinite(record[field])) {
      return fail(`${shown}: ${field} is missing or not a number`);
    }
  }

  const match = LINE.exec(readText(join(root, 'README.md')));
  if (!match) return fail('README.md has no Footprint line');

  // <what>, the README value and the record value; numbers are compared as integers.
  const checks = [
    ['peak memory', Number(match[1]), Math.round(record.peak_memory_mb)],
    ['disk', Number(match[2]), Math.round(record.disk_mb)],
    ['first build', Number(match[3]), Math.round(record.first_build_seconds)],
    ['machine', match[4], record.machine],
  ];
  let differs = false;
  for (const [what, inReadme, inRecord] of checks) {
    if (inReadme !== inRecord) {
      process.stderr.write(`footprint: README.md states ${what} ${inReadme}, the latest record says ${inRecord}\n`);
      differs = true;
    }
  }
  if (differs) {
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`footprint: README matches ${latest}\n`);
}

main();
