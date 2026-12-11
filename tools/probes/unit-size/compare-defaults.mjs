#!/usr/bin/env node
// Checks that decision record 0019 values equal the config slice defaults.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const RECORD_LINES = [
  ['unitMaximum', 'unit maximum', /^Hard maximum of a unit:\s*(\d+(?:\.\d+)?)/m],
  ['ratioFloor', 'ratio floor', /^Length ratio floor:\s*(\d+(?:\.\d+)?)/m],
  ['ratioCeiling', 'ratio ceiling', /^Length ratio ceiling:\s*(\d+(?:\.\d+)?)/m],
];

// Read the three record values from their lines.
export function readRecordValues(text) {
  const values = {};
  for (const [key, label, re] of RECORD_LINES) {
    const match = re.exec(text);
    if (!match) throw new Error(`record has no ${label} line`);
    values[key] = Number(match[1]);
  }
  return values;
}

// Read the default number from the first slice line matching keyRe.
export function readSliceValue(text, keyRe) {
  const line = text.split(/\r?\n/).find((l) => keyRe.test(l));
  if (line === undefined) return null;
  const named = /default\s*[:=]\s*["']?(\d+(?:\.\d+)?)/.exec(line);
  if (named) return Number(named[1]);
  const all = line.match(/(?<![\w.])\d+(?:\.\d+)?(?![\w])/g);
  return all ? Number(all[all.length - 1]) : null;
}

function main(argv) {
  const i = argv.indexOf('--root');
  const root = i >= 0 && argv[i + 1] ? argv[i + 1] : process.cwd();
  let record;
  try {
    const dir = join(root, 'docs', 'adr');
    const name = readdirSync(dir).filter((f) => f.startsWith('0019-') && f.endsWith('.md')).sort()[0];
    if (!name) throw new Error('no record 0019 found in docs/adr');
    record = readRecordValues(readFileSync(join(dir, name), 'utf8'));
  } catch (err) {
    console.error(`error: ${err.message}`);
    return 2;
  }
  const slices = join(root, 'packages', 'config', 'src', 'slices');
  const checks = [
    ['units.ts', 'unit maximum', /MAX/i, record.unitMaximum],
    ['translate.ts', 'ratio floor', /FLOOR/i, record.ratioFloor],
    ['translate.ts', 'ratio ceiling', /CEILING/i, record.ratioCeiling],
  ];
  const texts = new Map();
  let failures = 0;
  for (const [file, name, keyRe, expected] of checks) {
    if (!texts.has(file)) {
      const path = join(slices, file);
      texts.set(file, existsSync(path) ? readFileSync(path, 'utf8') : null);
      if (texts.get(file) === null) console.log(`slice not present: packages/config/src/slices/${file}`);
    }
    const text = texts.get(file);
    if (text === null) continue;
    const value = readSliceValue(text, keyRe);
    const ok = value === expected;
    if (!ok) failures++;
    console.log(value === null ? `${file}: no value found for ${name}`
      : ok ? `${file}: ${name} is ${value}, matches record 0019`
      : `${file}: ${name} is ${value}, record 0019 says ${expected}`);
  }
  return failures > 0 ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
