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

// Skip a string and return the first index after it.
function skipString(text, start) {
  const quote = text[start];
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2;
    } else if (text[i] === quote) {
      return i + 1;
    } else {
      i++;
    }
  }
  return i;
}

// Replace comments with spaces while preserving strings and newlines.
function stripComments(text) {
  let result = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      const end = skipString(text, i);
      result += text.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      const line = text[i + 1] === '/';
      result += '  ';
      i += 2;
      while (i < text.length) {
        if (line && (text[i] === '\n' || text[i] === '\r')) break;
        if (!line && text[i] === '*' && text[i + 1] === '/') {
          result += '  ';
          i += 2;
          break;
        }
        result += text[i] === '\n' || text[i] === '\r' ? text[i] : ' ';
        i++;
      }
      continue;
    }
    result += ch;
    i++;
  }
  return result;
}

// Skip whitespace from an index.
function skipWhitespace(text, start) {
  let i = start;
  while (i < text.length && /\s/.test(text[i])) i++;
  return i;
}

// Find object entries without looking inside string literals.
function findEntries(text) {
  const entries = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    let end;
    if (ch === "'" || ch === '"') {
      end = skipString(text, i);
    } else if (/[A-Za-z_$]/.test(ch)) {
      end = i + 1;
      while (end < text.length && /[\w$]/.test(text[end])) end++;
    } else {
      i = ch === '`' ? skipString(text, i) : i + 1;
      continue;
    }
    const colon = skipWhitespace(text, end);
    if (text[colon] === ':') {
      const open = skipWhitespace(text, colon + 1);
      if (text[open] === '{') {
        entries.push({ name: text.slice(i, end), open });
        i = open + 1;
        continue;
      }
    }
    i = end;
  }
  return entries;
}

// Read the sole top-level default in one entry block.
function readBlockDefault(text, open, name) {
  const defaults = [];
  let depth = 1;
  let i = open + 1;
  while (i < text.length && depth > 0) {
    const ch = text[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipString(text, i);
      continue;
    }
    if (ch === '{') {
      depth++;
      i++;
      continue;
    }
    if (ch === '}') {
      depth--;
      i++;
      continue;
    }
    if (depth === 1 && text.startsWith('default', i)
      && !/[\w$]/.test(text[i - 1] || '') && !/[\w$]/.test(text[i + 7] || '')) {
      const colon = skipWhitespace(text, i + 7);
      if (text[colon] === ':') {
        defaults.push(skipWhitespace(text, colon + 1));
        i = colon + 1;
        continue;
      }
    }
    i++;
  }
  if (defaults.length === 0) return null;
  if (defaults.length > 1) throw new Error('ambiguous: more than one default in ' + name);
  const numberRe = /\d+(?:\.\d+)?(?![\w$.])/y;
  numberRe.lastIndex = defaults[0];
  const match = numberRe.exec(text);
  if (!match) throw new Error(`default of ${name} is not a number literal`);
  return Number(match[0]);
}

// Read the declared default from the one entry matching keyRe.
export function readSliceValue(text, keyRe) {
  const stripped = stripComments(text);
  const nameRe = new RegExp(keyRe.source, keyRe.flags.replace(/[gy]/g, ''));
  const candidates = findEntries(stripped).filter((entry) => nameRe.test(entry.name));
  if (candidates.length === 0) return null;
  if (candidates.length > 1) {
    const names = candidates.map((entry) => entry.name);
    throw new Error(`ambiguous: ${candidates.length} entries match ${keyRe}: ${names.join(', ')}`);
  }
  const { name, open } = candidates[0];
  return readBlockDefault(stripped, open, name);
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
    let value;
    try {
      value = readSliceValue(text, keyRe);
    } catch (err) {
      failures++;
      console.log(`${file}: ${name}: ${err.message}`);
      continue;
    }
    const ok = value === expected;
    if (!ok) failures++;
    console.log(value === null ? `${file}: no value found for ${name}`
      : ok ? `${file}: ${name} is ${value}, matches record 0019`
      : `${file}: ${name} is ${value}, record 0019 says ${expected}`);
  }
  return failures > 0 ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
