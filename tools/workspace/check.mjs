#!/usr/bin/env node
// Workspace policy checker: versions, jest projects, queue libraries, compose files.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse, parseAllDocuments } from 'yaml';

const DEP_SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies'];
const MANIFEST_SECTIONS = [...DEP_SECTIONS, 'peerDependencies'];
const FORBIDDEN_QUEUES = new Set([
  'bullmq', 'bull', 'bee-queue', 'kue', 'agenda', 'graphile-worker', 'redis',
  'ioredis', '@redis/client', 'amqplib', '@nestjs/bull', '@nestjs/bullmq',
]);
const JEST_CONFIGS = ['jest.config.js', 'jest.config.cjs', 'jest.config.mjs', 'jest.config.ts'];

const violations = [];
const report = [];

// Record a violation and print it to stderr right away.
function bad(subject, message) {
  violations.push(subject);
  process.stderr.write(`check: ${subject}: ${message}\n`);
}

function parseArgs(argv) {
  let root = process.cwd();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root' && i + 1 < argv.length) root = argv[++i];
    else return null;
  }
  return resolve(root);
}

function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function readYaml(file, label) {
  const text = readText(file);
  if (text === null) {
    bad(label, 'file not found');
    return null;
  }
  try {
    // A lock file may open with a document of its own (the package manager itself); the project's
    // document is the last one.
    const docs = parseAllDocuments(text).map((d) => d.toJS() ?? {});
    return docs[docs.length - 1] ?? {};
  } catch (err) {
    bad(label, `invalid YAML (${err.message.split('\n')[0]})`);
    return null;
  }
}

function readManifest(file, label) {
  const text = readText(file);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    bad(label, 'invalid package.json');
    return null;
  }
}

// ---- 1. versions ----

// Collect resolved versions of every package from the lock importers.
function collectVersions(lock) {
  const found = new Map();
  for (const importer of Object.values(lock?.importers ?? {})) {
    for (const section of DEP_SECTIONS) {
      for (const [name, entry] of Object.entries(importer?.[section] ?? {})) {
        const raw = typeof entry === 'string' ? entry : entry?.version;
        if (typeof raw !== 'string' || raw.startsWith('link:')) continue;
        const version = raw.split('(')[0];
        if (!found.has(name)) found.set(name, []);
        if (!found.get(name).includes(version)) found.get(name).push(version);
      }
    }
  }
  return found;
}

function checkVersions(root, lock) {
  const found = collectVersions(lock);
  const hasWeb = existsSync(join(root, 'apps', 'web'));
  const rules = [
    { name: 'prisma', need: '7.x', ok: (m) => m[0] === 7 },
    { name: '@nestjs/core', need: '12.x', ok: (m) => m[0] === 12 },
    { name: 'next', need: '16.x', ok: (m) => m[0] === 16, optional: !hasWeb },
    { name: 'typescript', need: '6.0.x', ok: (m) => m[0] === 6 && m[1] === 0 },
  ];
  for (const rule of rules) {
    const versions = found.get(rule.name);
    if (!versions || versions.length === 0) {
      if (!rule.optional) bad(rule.name, 'not resolved in any importer');
      continue;
    }
    report.push(`${rule.name} ${versions.join(', ')}`);
    const allOk = versions.every((v) => rule.ok(v.split('.').map((p) => parseInt(p, 10))));
    if (!allOk) bad(rule.name, `resolved ${versions.join(', ')}, need ${rule.need}`);
  }
}

// ---- 2. projects ----

function listProjects(root, workspace) {
  const paths = new Set();
  for (const glob of workspace?.packages ?? []) {
    if (typeof glob !== 'string' || glob.startsWith('!')) continue;
    if (glob.endsWith('/*')) {
      const base = glob.slice(0, -2);
      const dir = join(root, base);
      if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
      for (const entry of readdirSync(dir)) {
        if (existsSync(join(dir, entry, 'package.json'))) paths.add(`${base}/${entry}`);
      }
    } else if (existsSync(join(root, glob, 'package.json'))) {
      paths.add(glob);
    }
  }
  return [...paths].sort();
}

function projectLabel(path) {
  return path.startsWith('apps/') ? path.slice('apps/'.length) : path;
}

// Decide the transformer from the jest config text; returns its label or null.
function findTransformer(path, text) {
  if (text.includes('@swc/jest')) return '@swc/jest';
  if (text.includes('ts-jest')) {
    if (text.includes('isolatedModules: true')) return 'ts-jest (isolatedModules)';
    bad(path, 'ts-jest type-checks in its transformer (need @swc/jest or isolatedModules: true)');
    return null;
  }
  bad(path, 'no recognised jest transformer (need @swc/jest or ts-jest with isolatedModules)');
  return null;
}

function checkJestConfig(path, configText) {
  const transformer = findTransformer(path, configText);
  if (!/coverageProvider:\s*['"]istanbul['"]/.test(configText)) {
    bad(path, 'coverage provider must be istanbul');
  }
  return transformer;
}

function checkTypecheck(path, scripts) {
  const tc = scripts.typecheck;
  if (typeof tc !== 'string' || !tc.includes('tsc') || !tc.includes('--noEmit')) {
    bad(path, 'no typecheck script (tsc --noEmit)');
  }
}

function checkProject(root, path, manifest) {
  const dir = join(root, path);
  const scripts = manifest.scripts ?? {};
  const test = scripts.test;
  const configName = JEST_CONFIGS.find((name) => existsSync(join(dir, name)));

  if (typeof test !== 'string') {
    if (configName) bad(path, 'jest config present but no test script');
    return;
  }
  if (test.includes('vitest')) {
    if (path.startsWith('apps/')) report.push(`${projectLabel(path)}: vitest (exempt)`);
    else bad(path, 'test target runs vitest, need jest');
    return;
  }
  if (!test.includes('jest')) bad(path, 'test script must run jest');
  else if (!test.includes('--experimental-vm-modules')) {
    bad(path, 'test script lacks --experimental-vm-modules');
  }
  if (!configName) {
    bad(path, 'no jest config file found');
  } else {
    const transformer = checkJestConfig(path, readText(join(dir, configName)) ?? '');
    if (transformer) report.push(`${projectLabel(path)}: jest, ${transformer}`);
  }
  checkTypecheck(path, scripts);
}

function checkProjects(root, projects) {
  const manifests = new Map();
  for (const path of projects) {
    const manifest = readManifest(join(root, path, 'package.json'), `${path}/package.json`);
    if (!manifest) continue;
    manifests.set(path, manifest);
    checkProject(root, path, manifest);
  }
  return manifests;
}

// ---- 3. queue libraries ----

function checkManifestQueues(rel, manifest, usedAllowed) {
  for (const section of MANIFEST_SECTIONS) {
    for (const name of Object.keys(manifest?.[section] ?? {})) {
      if (name === 'pg-boss') usedAllowed.add(name);
      else if (FORBIDDEN_QUEUES.has(name)) {
        bad(rel, `${name} (queue library other than pg-boss)`);
      }
    }
  }
}

// Extract the package name from a lock `packages:` key such as '@scope/name@1.0.0'.
function lockKeyName(key) {
  let k = key.trim().replace(/^['"]|['"]$/g, '').replace(/^\//, '').split('(')[0];
  const at = k.lastIndexOf('@');
  return at > 0 ? k.slice(0, at) : k;
}

function checkLockQueues(lock) {
  const seen = new Set();
  for (const key of Object.keys(lock?.packages ?? {})) {
    const name = lockKeyName(key);
    if (!FORBIDDEN_QUEUES.has(name) || seen.has(name)) continue;
    seen.add(name);
    bad('pnpm-lock.yaml', `${name} (queue library other than pg-boss)`);
  }
}

function checkQueues(root, manifests, lock) {
  const usedAllowed = new Set();
  const rootManifest = readManifest(join(root, 'package.json'), 'package.json');
  if (rootManifest) checkManifestQueues('package.json', rootManifest, usedAllowed);
  for (const [path, manifest] of manifests) {
    checkManifestQueues(`${path}/package.json`, manifest, usedAllowed);
  }
  checkLockQueues(lock);
  report.push(`queue libraries: ${usedAllowed.size ? 'pg-boss' : 'none'}`);
}

// ---- 4. compose ----

function isRedisImage(image) {
  return String(image).toLowerCase().split('/').some(
    (seg) => seg === 'redis' || seg.startsWith('redis:') || seg.startsWith('redis@'),
  );
}

function checkCompose(root) {
  const dir = join(root, 'compose');
  if (!existsSync(dir)) return;
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.yml')).sort()) {
    const doc = readYaml(join(dir, file), `compose/${file}`);
    for (const [name, service] of Object.entries(doc?.services ?? {})) {
      if (typeof service?.image === 'string' && isRedisImage(service.image)) {
        bad(`compose/${file}`, `service ${name} runs redis`);
      }
    }
  }
}

// ---- main ----

async function main() {
  if (process.argv.includes('--documents')) {
    // The documents check lives in its own module; it parses its own flags (--root, --history).
    const { runDocuments } = await import('./documents.mjs');
    process.exit(runDocuments(process.argv.slice(2)));
  }
  const root = parseArgs(process.argv.slice(2));
  if (root === null) {
    process.stderr.write('usage: node tools/workspace/check.mjs [--root <dir>]\n');
    process.exit(2);
  }
  const lock = readYaml(join(root, 'pnpm-lock.yaml'), 'pnpm-lock.yaml');
  const workspace = readYaml(join(root, 'pnpm-workspace.yaml'), 'pnpm-workspace.yaml');
  if (lock) checkVersions(root, lock);
  const manifests = checkProjects(root, listProjects(root, workspace));
  checkQueues(root, manifests, lock);
  checkCompose(root);
  report.push('queue option: off');
  process.stdout.write(`${report.join('\n')}\n`);
  process.exit(violations.length > 0 ? 1 : 0);
}

main();
