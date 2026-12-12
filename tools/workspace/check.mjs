#!/usr/bin/env node
// Workspace policy checker: versions, jest projects, queue libraries, compose files.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse, parseAllDocuments } from 'yaml';
import { checkDockerfiles } from './dockerfiles.mjs';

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

function effectiveTestCommand(root, path, manifest) {
  const file = join(root, path, 'project.json');
  if (existsSync(file)) {
    const project = readManifest(file, `${path}/project.json`);
    if (project?.targets && Object.hasOwn(project.targets, 'test')) {
      const target = project.targets.test;
      const options = target?.options;
      if (typeof options?.command === 'string') return options.command;
      if (
        Array.isArray(options?.commands)
        && options.commands.every((command) => typeof command === 'string')
      ) {
        return options.commands.join(' && ');
      }
      if (target?.executor === '@nx/jest:jest') return 'jest --experimental-vm-modules';
      return '';
    }
  }
  return manifest.scripts?.test;
}

function checkProject(root, path, manifest) {
  const dir = join(root, path);
  const scripts = manifest.scripts ?? {};
  const test = effectiveTestCommand(root, path, manifest);
  const configName = JEST_CONFIGS.find((name) => existsSync(join(dir, name)));

  if (typeof test !== 'string') {
    if (configName) bad(path, 'jest config present but no test script');
    if (path.startsWith('packages/')) bad(path, 'no test target: every package runs its tests on Jest');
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

// A project reads another project through its built declarations (dist), the same way everywhere. A tsconfig
// `paths` entry that points at another project's source puts the same type in the program twice, once from
// the source and once from dist through a project that imports it by name, and `tsc` then fails with two
// types that look the same and are not assignable to each other.
function checkTsconfigPaths(root, path) {
  const dir = join(root, path);
  for (const name of readdirSync(dir).filter((f) => /^tsconfig.*\.json$/.test(f)).sort()) {
    const config = readManifest(join(dir, name), `${path}/${name}`);
    for (const [alias, targets] of Object.entries(config?.compilerOptions?.paths ?? {})) {
      for (const target of Array.isArray(targets) ? targets : []) {
        if (/^(\.\.\/)+[^/]+\/src(\/|$)/.test(target)) {
          bad(`${path}/${name}`, `paths maps ${alias} to the source of another project (${target}); resolve it through dist`);
        }
      }
    }
  }
}

function checkProjects(root, projects) {
  const manifests = new Map();
  for (const path of projects) {
    const manifest = readManifest(join(root, path, 'package.json'), `${path}/package.json`);
    if (!manifest) continue;
    manifests.set(path, manifest);
    checkProject(root, path, manifest);
    checkTsconfigPaths(root, path);
  }
  return manifests;
}

// ---- 3. queue libraries ----

const QUEUE_LIBRARY_PATTERN = /(^|[/@._-])(bull|bullmq|bee-queue|kue|agenda|graphile-worker|redis|ioredis|amqplib|rabbitmq|rsmq|bree)([/@._-]|$)/i;

function isForbiddenQueue(name) {
  return name !== 'pg-boss'
    && (FORBIDDEN_QUEUES.has(name) || QUEUE_LIBRARY_PATTERN.test(name));
}

function checkManifestQueues(rel, manifest, libraries, forbidden) {
  for (const section of MANIFEST_SECTIONS) {
    for (const name of Object.keys(manifest?.[section] ?? {})) {
      const isForbidden = isForbiddenQueue(name);
      if (name === 'pg-boss' || isForbidden) libraries.add(name);
      if (isForbidden) {
        forbidden.add(name);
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

function checkLockQueues(lock, libraries, forbidden) {
  const seen = new Set();
  for (const key of Object.keys(lock?.packages ?? {})) {
    const name = lockKeyName(key);
    const isForbidden = isForbiddenQueue(name);
    if (name !== 'pg-boss' && !isForbidden) continue;
    libraries.add(name);
    if (!isForbidden || seen.has(name)) continue;
    seen.add(name);
    forbidden.add(name);
    bad('pnpm-lock.yaml', `${name} (queue library other than pg-boss)`);
  }
}

function checkQueues(root, manifests, lock) {
  const libraries = new Set();
  const forbidden = new Set();
  const rootManifest = readManifest(join(root, 'package.json'), 'package.json');
  if (rootManifest) checkManifestQueues('package.json', rootManifest, libraries, forbidden);
  for (const [path, manifest] of manifests) {
    checkManifestQueues(`${path}/package.json`, manifest, libraries, forbidden);
  }
  checkLockQueues(lock, libraries, forbidden);
  const names = [...libraries].sort();
  report.push(`queue libraries: ${names.length ? names.join(', ') : 'none'}`);
  return [...forbidden].sort();
}

// ---- 4. compose ----

function isRedisImage(image) {
  return String(image).toLowerCase().split('/').some(
    (seg) => seg === 'redis' || seg.startsWith('redis:') || seg.startsWith('redis@'),
  );
}

function checkComposeFile(file, label) {
  const doc = readYaml(file, label);
  for (const [name, service] of Object.entries(doc?.services ?? {})) {
    if (typeof service?.image === 'string' && isRedisImage(service.image)) {
      bad(label, `service ${name} runs redis`);
    }
  }
}

function checkCompose(root) {
  const dir = join(root, 'compose');
  if (existsSync(dir)) {
    for (
      const file of readdirSync(dir)
        .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
        .sort()
    ) {
      checkComposeFile(join(dir, file), `compose/${file}`);
    }
  }
  for (const file of ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml']) {
    const path = join(root, file);
    if (existsSync(path)) checkComposeFile(path, file);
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
  const forbiddenQueues = checkQueues(root, manifests, lock);
  checkCompose(root);
  for (const p of checkDockerfiles(root)) bad(p.subject, p.message);
  const queueOption = forbiddenQueues.length
    ? `queue option: on (${forbiddenQueues.join(', ')})`
    : 'queue option: off';
  report.push(queueOption);
  process.stdout.write(`${report.join('\n')}\n`);
  process.exit(violations.length > 0 ? 1 : 0);
}

main();
