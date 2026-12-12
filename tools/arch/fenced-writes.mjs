#!/usr/bin/env node
// Architecture check: fenced writes, test-only constructors, env durations.
import fs from 'node:fs';
import path from 'node:path';

const EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs']);
const SKIP_DIRS = new Set(['node_modules', 'dist', 'generated', '.git']);
const TEST_DIRS = new Set(['test', 'tests', '__tests__']);
const SCAN_ROOTS = ['apps/worker', 'packages'];
const FENCE_PACKAGES = ['packages/queue/', 'packages/ledger/', 'packages/db/'];
const TESTING_FREE = ['packages/queue/', 'packages/ledger/'];
const TESTING_SUFFIXES = ['queue/testing', 'ledger/testing', 'ledger/src/testing'];
const SQL_WRITE = /\b(?:INSERT|UPDATE|DELETE)\b|\bappend_job_event\b|\btransition_job\b/i;
const MODEL_CALL = /((?:[A-Za-z_$][\w$]*)(?:\.[A-Za-z_$][\w$]*)*)\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(/g;
const IMPORT_PATTERNS = [
  /\b(?:import|export)\b[^;]*?\bfrom\s*(['"`])([^'"`\r\n]*)\1/g,
  /\bimport\s*(['"`])([^'"`\r\n]*)\1/g,
  /\brequire\s*\(\s*(['"`])([^'"`\r\n]*)\1\s*\)/g,
  /\bimport\s*\(\s*(['"`])([^'"`\r\n]*)\1\s*[,)]/g,
];

const EXCEPTIONS = [
  {
    id: 'memo-claim',
    reason: 'a claim is taken before any result exists',
    guard: 'lease, holder and claim id',
    paths: ['packages/memo/**'],
  },
  {
    id: 'run-reaper',
    reason: 'run rows are closed by a start-up or periodic reaper or by a run deadline, which holds no item and the attempt is gone',
    guard: 'conditional update on token, recorded attempt and state',
    paths: ['packages/runs/src/reaper/**'],
  },
  {
    id: 'upload-receiving',
    reason: 'upload rows in receiving and their reaper are written by the API process, which holds no queue item',
    guard: 'lease and conditional move',
    paths: ['packages/uploads/src/receiving/**'],
  },
  {
    id: 'delivery-counts',
    reason: 'the runtime writes delivery and failure counts, which describe deliveries',
    guard: 'increment conditional on the item id and retry count it counts',
    paths: ['apps/worker/src/runtime/**'],
  },
  {
    id: 'job-deadline-reaper',
    reason: 'a job failed by the job deadline reaper, which holds no item',
    guard: 'the transition function of the job state machine, which refuses a job already in a terminal state',
    paths: ['apps/worker/src/runtime/reaper/**'],
  },
];

function parseArgs(argv) {
  let root = path.resolve(import.meta.dirname, '../..');
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root') {
      if (argv[i + 1] === undefined) {
        throw new Error('--root needs a value');
      }
      root = path.resolve(argv[++i]);
    } else {
      throw new Error(`unknown option: ${argv[i]}`);
    }
  }
  return { root };
}

function* walk(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => cmp(a.name, b.name));
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        yield* walk(abs);
      }
    } else if (entry.isFile() && EXTENSIONS.has(path.extname(entry.name))) {
      yield abs;
    }
  }
}

function cmp(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isTestFile(rel) {
  const segments = rel.split('/');
  const base = segments[segments.length - 1];
  if (base.includes('.spec.') || base.includes('.test.')) {
    return true;
  }
  return segments.slice(0, -1).some((s) => TEST_DIRS.has(s));
}

function skipQuoted(text, start) {
  const quote = text[start];
  let i = start + 1;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\') {
      i += 2;
    } else if (c === quote) {
      return i + 1;
    } else if (c === '\n' && quote !== '`') {
      return i;
    } else {
      i++;
    }
  }
  return text.length;
}

function stripComments(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') {
        i++;
      }
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else if (c === '"' || c === "'" || c === '`') {
      const stop = skipQuoted(text, i);
      out += text.slice(i, stop);
      i = stop;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function matchingClose(text, openIndex) {
  let depth = 0;
  let i = openIndex;
  while (i < text.length) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') {
      i = skipQuoted(text, i);
      continue;
    }
    if (c === '(') {
      depth++;
    } else if (c === ')') {
      depth--;
      if (depth === 0) {
        return i;
      }
    }
    i++;
  }
  return text.length;
}

function fencedRegions(text) {
  const regions = [];
  for (const m of text.matchAll(/\bfencedWrite\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    regions.push([open, matchingClose(text, open)]);
  }
  return regions;
}

function writesIn(text) {
  const found = [];
  for (const m of text.matchAll(/\.\$executeRaw(?:Unsafe)?\s*(?:<[^<>()]*>)?\s*[`(]/g)) {
    found.push(m.index);
  }
  for (const m of text.matchAll(/\.\$queryRaw(?:Unsafe)?\s*(?:<[^<>()]*>)?\s*([`(])/g)) {
    const open = m.index + m[0].length - 1;
    const end = m[1] === '`' ? skipQuoted(text, open) : matchingClose(text, open);
    if (SQL_WRITE.test(text.slice(open, end))) {
      found.push(m.index);
    }
  }
  for (const m of text.matchAll(MODEL_CALL)) {
    if (m[1].split('.').length >= 2) {
      found.push(m.index);
    }
  }
  return found;
}

function specifierBanned(spec) {
  const bare = spec.replace(/\.(?:ts|js|mjs|cjs)$/, '');
  return TESTING_SUFFIXES.some((s) => bare.endsWith(s));
}

function importViolations(text) {
  for (const pattern of IMPORT_PATTERNS) {
    for (const m of text.matchAll(pattern)) {
      if (specifierBanned(m[2])) {
        return true;
      }
    }
  }
  return false;
}

function isDurationName(name) {
  return /(?:_S|_MS|_SECONDS|_MINUTES)$/.test(name) ||
    /TIMEOUT|DEADLINE|INTERVAL|TTL|LEASE|BACKOFF|DELAY/.test(name);
}

function envViolations(text) {
  const pattern = /\bprocess\.env(?:\.([A-Za-z_$][\w$]*)|\[\s*(['"])([^'"]*)\2\s*\])/g;
  for (const m of text.matchAll(pattern)) {
    if (isDurationName(m[1] ?? m[3])) {
      return true;
    }
  }
  return false;
}

function inException(rel) {
  return EXCEPTIONS.some((e) => e.paths.some((glob) => {
    if (glob.endsWith('/**')) {
      return rel.startsWith(glob.slice(0, -2));
    }
    return rel === glob;
  }));
}

function isHandlerCode(rel) {
  return !FENCE_PACKAGES.some((p) => rel.startsWith(p)) && !inException(rel);
}

function checkFile(rel, text) {
  const rules = [];
  if (isHandlerCode(rel)) {
    const regions = fencedRegions(text);
    const fenced = (i) => regions.some(([open, close]) => i > open && i < close);
    if (writesIn(text).some((i) => !fenced(i))) {
      rules.push('unfenced-write');
    }
  }
  if (!TESTING_FREE.some((p) => rel.startsWith(p)) && importViolations(text)) {
    rules.push('testing-constructor-import');
  }
  if (!rel.startsWith('packages/config/src/') && envViolations(text)) {
    rules.push('env-duration');
  }
  return rules;
}

function isDirectory(dir) {
  return fs.existsSync(dir) && fs.statSync(dir).isDirectory();
}

function main() {
  const { root } = parseArgs(process.argv.slice(2));
  const found = [];
  for (const sub of SCAN_ROOTS) {
    const dir = path.join(root, sub);
    if (!isDirectory(dir)) {
      continue;
    }
    for (const abs of walk(dir)) {
      const rel = path.relative(root, abs).split(path.sep).join('/');
      if (isTestFile(rel)) {
        continue;
      }
      const text = stripComments(fs.readFileSync(abs, 'utf8'));
      for (const rule of checkFile(rel, text)) {
        found.push({ file: rel, rule });
      }
    }
  }
  found.sort((a, b) => cmp(a.file, b.file) || cmp(a.rule, b.rule));
  const report = { exceptions: EXCEPTIONS, violations: found };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exitCode = found.length > 0 ? 1 : 0;
}

main();
