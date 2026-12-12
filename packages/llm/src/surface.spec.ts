import * as fs from 'node:fs';
import * as path from 'node:path';

const ROOT = path.resolve(__dirname, '../../..');
const EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs']);
const SKIPPED = new Set(['node_modules', 'dist', 'generated', '.next', '.git']);
const posix = (value: string) => value.split(path.sep).join('/');
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');

function filesUnder(directory: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    const relative = posix(path.relative(ROOT, absolute));
    if (entry.isDirectory()) {
      if (SKIPPED.has(entry.name) || relative === 'tools/probes') continue;
      files.push(...filesUnder(absolute));
    } else if (entry.isFile() && EXTENSIONS.has(path.extname(entry.name))) {
      files.push(relative);
    }
  }
  return files.sort();
}

function isTestFile(file: string): boolean {
  const parts = file.split('/');
  return /(?:\.spec\.|\.test\.)/.test(path.posix.basename(file))
    || parts.slice(0, -1).some((part) => ['test', 'tests', '__tests__'].includes(part));
}

const nonTestFiles = () => filesUnder(ROOT).filter((file) => !isTestFile(file));
const llmFiles = () => filesUnder(path.join(ROOT, 'packages/llm/src')).filter((file) => !isTestFile(file));

function specifiers(source: string): string[] {
  const pattern = /(?:\bfrom\s*|\bimport\s*|\brequire\s*\(\s*|\bimport\s*\(\s*)['"]([^'"]+)['"]/g;
  return Array.from(source.matchAll(pattern), (match) => match[1]);
}

const importsOpenai = (source: string) => specifiers(source)
  .some((specifier) => specifier === 'openai' || specifier.startsWith('openai/'));

const constructsClient = (source: string) => source.includes('new OpenAI(');

function resolvesTo(fromFile: string, specifier: string, target: string): boolean {
  if (!specifier.startsWith('.')) return false;
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
  return resolved === target || [...EXTENSIONS].some((extension) => resolved === `${target}${extension}`);
}

const resolves = (fromFile: string, specifier: string) =>
  specifier === '@document-translator/llm/testing' || resolvesTo(fromFile, specifier, 'packages/llm/testing');

function importsTestingEntry(source: string, fromFile: string): boolean {
  return specifiers(source).some((specifier) => resolves(fromFile, specifier));
}

function violatesLedgerBoundary(source: string, fromFile: string): boolean {
  const forbidden = ['@document-translator/db', '@document-translator/ledger/fencing', '@document-translator/queue/testing'];
  return ['ledger_events', '$executeRaw', '$queryRaw'].some((token) => source.includes(token))
    || specifiers(source).some((specifier) => forbidden.includes(specifier)
      || resolvesTo(fromFile, specifier, 'packages/queue/testing'));
}

function importsLedgerWrites(source: string): boolean {
  const statements = source.match(/\bimport\s*\{[^}]+\}\s*from\s*['"]@document-translator\/ledger['"]/g) ?? [];
  return /\breserve\b/.test(statements.join(' ')) && /\bsettle\b/.test(statements.join(' '));
}

const readsEnvironment = (source: string) => source.includes('process.env');
const hasDefaultDuration = (source: string) =>
  /\b(?:timeoutMs|retries|backoffMs)\s*(?:\?\?|\|\|)\s*\d|\btimeoutMs\s*=\s*\d/.test(source);

test('the public entry exports exactly the gateway surface and no testing code', () => {
  const entry: any = require('./index');
  const testing: any = require('../testing');
  expect(Object.keys(entry).sort()).toEqual(['createGateway', 'createOpenAiProvider', 'createGatewayModel', 'ModelCallFailed', 'GatewayError', 'MODEL_PRICES'].sort());
  for (const name of ['createFakeProvider', 'installNetworkGuard', 'assertNoRemoteConnection']) {
    expect(typeof testing[name]).toBe('function');
  }
});

test('only openai.ts imports the openai package and constructs a client', () => {
  const positives = [
    `import OpenAI from 'openai'`,
    `const x = require("openai")`,
    `await import('openai')`,
    `export { y } from 'openai'`,
    `import z from "openai/helpers/zod"`,
  ];
  for (const sample of positives) expect(importsOpenai(sample)).toBe(true);
  for (const sample of [`import a from '@openai/agents'`, `import b from 'openai-compat'`, `const s = 'openai is a company'`]) {
    expect(importsOpenai(sample)).toBe(false);
  }
  expect(constructsClient(`const client = new OpenAI({})`)).toBe(true);
  expect(constructsClient(`const client = new OpenAi({})`)).toBe(false);
  const files = nonTestFiles();
  const expected = ['packages/llm/src/openai.ts'];
  expect(files.filter((file) => importsOpenai(read(file)))).toEqual(expected);
  expect(files.filter((file) => constructsClient(read(file)))).toEqual(expected);
});

test('the gateway writes the ledger only through the fenced write it is given', () => {
  const file = 'packages/llm/src/a.ts';
  for (const sample of ['db.ledger_events', 'db.$executeRaw', 'db.$queryRaw']) {
    expect(violatesLedgerBoundary(sample, file)).toBe(true);
  }
  for (const specifier of ['@document-translator/db', '@document-translator/ledger/fencing', '@document-translator/queue/testing']) {
    expect(violatesLedgerBoundary(`import x from '${specifier}'`, file)).toBe(true);
  }
  expect(violatesLedgerBoundary(`import x from '../../queue/testing'`, file)).toBe(true);
  expect(violatesLedgerBoundary(`import { reserve, settle } from '@document-translator/ledger'`, file)).toBe(false);
  expect(importsLedgerWrites(`import { reserve, settle } from '@document-translator/ledger'`)).toBe(true);
  expect(importsLedgerWrites(`import { reserve } from '@document-translator/ledger'`)).toBe(false);
  const files = llmFiles();
  for (const sourceFile of files) expect(violatesLedgerBoundary(read(sourceFile), sourceFile)).toBe(false);
  expect(files.some((sourceFile) => importsLedgerWrites(read(sourceFile)))).toBe(true);
});

test('the gateway holds no default duration and reads no environment', () => {
  for (const sample of ['timeoutMs ?? 60000', 'retries || 1', 'backoffMs ?? 100', 'timeoutMs = 5000']) {
    expect(hasDefaultDuration(sample)).toBe(true);
  }
  for (const sample of ['timeoutMs: number', 'const x = options.timeoutMs']) {
    expect(hasDefaultDuration(sample)).toBe(false);
  }
  expect(readsEnvironment(`const key = process.env.OPENAI_API_KEY`)).toBe(true);
  expect(readsEnvironment(`const key = config.env.OPENAI_API_KEY`)).toBe(false);
  for (const file of llmFiles().filter((name) => name !== 'packages/llm/src/openai.ts')) {
    const source = read(file);
    expect(readsEnvironment(source)).toBe(false);
    expect(hasDefaultDuration(source)).toBe(false);
  }
});

test('no non-test file imports the testing entry of the llm package', () => {
  expect(resolves('packages/llm/src/a.ts', '../testing')).toBe(true);
  expect(resolves('packages/llm/src/a.ts', './testing')).toBe(false);
  expect(importsTestingEntry(`import x from '@document-translator/llm/testing'`, 'packages/llm/src/a.ts')).toBe(true);
  expect(importsTestingEntry(`const x = require('../testing')`, 'packages/llm/src/a.ts')).toBe(true);
  expect(importsTestingEntry(`import x from './testing'`, 'packages/llm/src/a.ts')).toBe(false);
  const offenders = nonTestFiles().filter((file) => importsTestingEntry(read(file), file));
  expect(offenders).toEqual([]);
});

test('the manifest and the lockfile declare the package', () => {
  const manifest = JSON.parse(read('packages/llm/package.json')) as any;
  expect(manifest.name).toBe('@document-translator/llm');
  // Every runtime package is built to dist (the images run the build); the testing entry stays a source file.
  expect(manifest.main).toBe('./dist/index.js');
  expect(manifest.exports).toMatchObject({ '.': { default: './dist/index.js' }, './testing': './testing.ts' });
  expect(manifest.dependencies['@document-translator/ledger']).toBeDefined();
  expect(manifest.dependencies.openai).toMatch(/^\d+\.\d+\.\d+$/);
  const queue = manifest.dependencies['@document-translator/queue'] ?? manifest.devDependencies?.['@document-translator/queue'];
  expect(typeof queue).toBe('string');
  const lockfile = read('pnpm-lock.yaml');
  expect(lockfile).toMatch(/^  packages\/llm:/m);
  expect(lockfile).toMatch(/openai@\d/);
});
