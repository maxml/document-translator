#!/usr/bin/env node
// Build check: forbidden import surfaces.
import fs from 'node:fs';
import path from 'node:path';

const SELF = 'packages/queue/bin/check-surface.mjs';
const BOSS = 'packages/queue/src/boss.ts';
const EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs'];
const EXT_RE = /\.(?:tsx|ts|mts|cts|mjs|cjs|js)$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'generated', '.next', '.git']);
const TEST_DIRS = new Set(['test', 'tests', '__tests__']);
const TESTING_PKG = '@document-translator/queue/testing';
const QUEUE_PKG = '@document-translator/queue';
const LEDGER_PKG = '@document-translator/ledger';
const LEDGER_FENCING = `${LEDGER_PKG}/fencing`;
const LEDGER_SRC = `${LEDGER_PKG}/src/`;

// Import specifier patterns; the specifier is capture group 2.
const PATTERNS = [
  /\b(?:import|export)\b[^;]*?\bfrom\s*(['"`])((?:(?!\$\{)[^'"`\r\n])*)\1/g,
  /\bimport\s*(['"`])((?:(?!\$\{)[^'"`\r\n])*)\1/g,
  /\brequire\s*\(\s*(['"`])((?:(?!\$\{)[^'"`\r\n])*)\1\s*\)/g,
  /\bimport\s*\(\s*(['"`])((?:(?!\$\{)[^'"`\r\n])*)\1\s*[,)]/g,
];

function parseArgs(argv) {
  let root = path.resolve(import.meta.dirname, '../../..');
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root') {
      const value = argv[++i];
      if (value === undefined) throw new Error('missing value for --root');
      root = path.resolve(value);
    } else {
      throw new Error(`unknown option: ${argv[i]}`);
    }
  }
  return root;
}

function* walk(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walk(full);
    } else if (entry.isFile() && EXTS.includes(path.extname(entry.name))) {
      yield full;
    }
  }
}

function isTestFile(rel) {
  const parts = rel.split('/');
  const base = parts.pop();
  if (base.includes('.spec.') || base.includes('.test.')) return true;
  return parts.some((p) => TEST_DIRS.has(p));
}

function specifiers(text) {
  const found = [];
  for (const re of PATTERNS) {
    for (const m of text.matchAll(re)) found.push(m[2]);
  }
  return found;
}

function isPgBoss(spec) {
  return spec === 'pg-boss' || spec.startsWith('pg-boss/');
}

function isRelativeSpecifier(spec) {
  return spec === '.' || spec === '..' || spec.startsWith('./') || spec.startsWith('../');
}

function isWithin(target, base) {
  const rel = path.relative(base, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function posixPath(value) {
  return value.split(path.sep).join('/');
}

// All accepted resolved paths of the testing entry file.
function testingTargets(root) {
  const base = path.join(root, 'packages', 'queue', 'testing');
  const targets = new Set();
  for (const stem of [base, path.join(base, 'index')]) {
    for (const ext of ['', ...EXTS]) targets.add(stem + ext);
  }
  return targets;
}

function isTestingEntry(spec, dir, targets) {
  if (spec === TESTING_PKG || spec.startsWith(`${TESTING_PKG}/`) ||
      spec.startsWith(`${TESTING_PKG}.`)) return true;
  if (!spec.startsWith('./') && !spec.startsWith('../')) return false;
  return targets.has(path.resolve(dir, spec));
}

function main() {
  const root = parseArgs(process.argv.slice(2));
  const targets = testingTargets(root);
  const queueDir = path.join(root, 'packages', 'queue');
  const probesDir = path.join(root, 'tools', 'probes');
  const ledgerDir = path.join(root, 'packages', 'ledger');
  const ledgerFenceStems = [
    posixPath(path.join(root, 'packages', 'ledger', 'src', 'fenced')),
    posixPath(path.join(root, 'packages', 'ledger', 'src', 'fencing')),
  ];
  const violations = [];
  for (const full of walk(root)) {
    const rel = path.relative(root, full).split(path.sep).join('/');
    // Research probes call the library on purpose and ship nothing (conductor decision).
    if (rel === SELF || isTestFile(rel) || rel.startsWith('tools/probes/')) continue;
    const specs = specifiers(fs.readFileSync(full, 'utf8'));
    if (rel !== BOSS && specs.some(isPgBoss)) {
      violations.push({ file: rel, rule: 'queue-library-import' });
    }
    const dir = path.dirname(full);
    const testingEntry = (s) => isTestingEntry(s, dir, targets);
    if (specs.some(testingEntry)) {
      violations.push({ file: rel, rule: 'testing-entry-import' });
    }
    const inQueue = isWithin(full, queueDir);
    if (!inQueue && specs.some((s) => {
      if (testingEntry(s)) return false;
      // The liveness subpath is a public entry of the package, not a deep import.
      if (s === `${QUEUE_PKG}/liveness`) return false;
      if (s.startsWith(`${QUEUE_PKG}/`)) return true;
      return isRelativeSpecifier(s) && isWithin(path.resolve(dir, s), queueDir);
    })) {
      violations.push({ file: rel, rule: 'queue-deep-import' });
    }
    if (specs.some((s) => isRelativeSpecifier(s) &&
        isWithin(path.resolve(dir, s), probesDir))) {
      violations.push({ file: rel, rule: 'probe-import' });
    }
    const inLedgerOrQueue = inQueue || isWithin(full, ledgerDir);
    if (!inLedgerOrQueue && specs.some((s) => {
      if (s === LEDGER_FENCING || s.startsWith(LEDGER_SRC) ||
          s.startsWith(`${LEDGER_PKG}/fenced`) ||
          s.startsWith(`${LEDGER_PKG}/fencing`)) return true;
      if (!isRelativeSpecifier(s)) return false;
      let resolved = posixPath(path.resolve(dir, s));
      resolved = resolved.replace(EXT_RE, '').replace(/\/index$/, '');
      return ledgerFenceStems.includes(resolved);
    })) {
      violations.push({ file: rel, rule: 'fence-maker-import' });
    }
  }
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  violations.sort((a, b) => cmp(a.file, b.file) || cmp(a.rule, b.rule));
  process.stdout.write(`${JSON.stringify({ violations })}\n`);
  process.exitCode = violations.length > 0 ? 1 : 0;
}

try {
  main();
} catch (err) {
  process.stderr.write(`check-surface: ${err.message}\n`);
  process.exitCode = 2;
}
