// Image policy: every workspace Dockerfile starts from one shared dependency stage, so a code change never
// reinstalls the dependencies and one `docker compose up --build` fetches them once, not once per image.
//
// The stage sits between two marker comments and must be byte-identical in all Dockerfiles that run pnpm.
// It copies only the files that decide the dependencies (package.json for the packageManager pin, the lock
// file, the workspace file) and runs `pnpm fetch`. A builder stage then continues FROM it, copies the tree and
// installs offline from the fetched store.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const BEGIN_MARKER = '# BEGIN SHARED DEPS STAGE';
export const END_MARKER = '# END SHARED DEPS STAGE';
const STAGE_NAME = 'deps';
const DEPENDENCY_FILES = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'];

// Joins backslash continuations and drops comments and blank lines: one instruction per entry.
function instructions(text) {
  const joined = text.replace(/\\\r?\n/g, ' ');
  return joined
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'));
}

// A COPY that brings in the whole build context: a source of `.`, `./`, or `*`.
function copiesWholeTree(line) {
  const m = /^COPY\s+(.*)$/i.exec(line);
  if (!m) return false;
  const args = m[1].split(/\s+/).filter((a) => !a.startsWith('--'));
  if (args.length < 2) return false;
  return args.slice(0, -1).some((src) => ['.', './', '*', './*'].includes(src));
}

// The Dockerfiles of the workspace: apps/*/Dockerfile and packages/*/Dockerfile that run pnpm.
export function listDockerfiles(root) {
  const found = [];
  for (const dir of ['apps', 'packages']) {
    const base = join(root, dir);
    if (!existsSync(base)) continue;
    for (const name of readdirSync(base).sort()) {
      const rel = `${dir}/${name}/Dockerfile`;
      const file = join(root, rel);
      if (!existsSync(file)) continue;
      const text = readFileSync(file, 'utf8');
      if (/\bpnpm\b/.test(text)) found.push({ rel, text });
    }
  }
  return found;
}

// Returns the list of violations as { subject, message }.
export function checkDockerfiles(root) {
  const problems = [];
  const bad = (subject, message) => problems.push({ subject, message });
  const files = listDockerfiles(root);
  const stages = new Map();

  for (const { rel, text } of files) {
    const begin = text.indexOf(BEGIN_MARKER);
    const end = text.indexOf(END_MARKER);
    if (begin === -1 || end === -1 || end < begin) {
      bad(rel, `shared dependency stage missing (expected ${BEGIN_MARKER} ... ${END_MARKER})`);
      continue;
    }
    const stage = text.slice(begin, end + END_MARKER.length);
    stages.set(rel, stage);

    // No whole-tree copy before the dependencies are fetched, and none inside the shared stage.
    for (const line of instructions(text.slice(0, end))) {
      if (copiesWholeTree(line)) bad(rel, `copies the whole tree before dependencies are fetched: ${line}`);
    }
    const stageLines = instructions(stage);
    if (!stageLines.some((l) => new RegExp(`^FROM\\s+\\S+\\s+AS\\s+${STAGE_NAME}$`, 'i').test(l))) {
      bad(rel, `the shared stage must be named "${STAGE_NAME}"`);
    }
    if (!stageLines.some((l) => /^RUN\s+pnpm\s+fetch$/.test(l))) bad(rel, 'the shared stage must run `pnpm fetch`');
    for (const needed of DEPENDENCY_FILES) {
      if (!stageLines.some((l) => /^COPY\s/i.test(l) && l.split(/\s+/).includes(needed))) {
        bad(rel, `the shared stage must copy ${needed}`);
      }
    }
    for (const l of stageLines) {
      if (/^ADD\s/i.test(l)) bad(rel, `the shared stage may only COPY: ${l}`);
      if (!/^COPY\s/i.test(l)) continue;
      const args = l.split(/\s+/).slice(1).filter((a) => !a.startsWith('--'));
      const extra = args.slice(0, -1).filter((a) => !DEPENDENCY_FILES.includes(a));
      if (extra.length > 0) bad(rel, `the shared stage copies more than the dependency-deciding files: ${extra.join(' ')}`);
    }

    // The installing stage continues from the shared stage and installs from the fetched store.
    const after = instructions(text.slice(end + END_MARKER.length));
    const installs = after.filter((l) => /^RUN\s+pnpm\s+install\b/.test(l));
    if (installs.length === 0) bad(rel, 'no `pnpm install` after the shared stage');
    for (const l of installs) {
      if (!/--offline\b/.test(l)) bad(rel, `install must use --offline: ${l}`);
      if (!/--frozen-lockfile\b/.test(l)) bad(rel, `install must use --frozen-lockfile: ${l}`);
    }
    if (!after.some((l) => new RegExp(`^FROM\\s+${STAGE_NAME}\\s+AS\\s+\\S+$`, 'i').test(l))) {
      bad(rel, `the builder stage must start FROM ${STAGE_NAME}`);
    }
    // Nothing else may install dependencies with a network round trip.
    for (const l of after) {
      if (/^RUN\s+pnpm\s+(install|i|add)\b/.test(l) && !/--offline\b/.test(l)) bad(rel, `network install: ${l}`);
    }
  }

  const distinct = new Set(stages.values());
  if (distinct.size > 1) {
    const counts = new Map();
    for (const s of stages.values()) counts.set(s, (counts.get(s) ?? 0) + 1);
    const common = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    for (const [rel, s] of stages) if (s !== common) bad(rel, 'shared dependency stage differs from the one in the other Dockerfiles');
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = process.argv[2] ?? process.cwd();
  const problems = checkDockerfiles(root);
  for (const p of problems) process.stderr.write(`dockerfiles: ${p.subject}: ${p.message}\n`);
  process.stdout.write(`dockerfiles: ${listDockerfiles(root).length} checked, ${problems.length} violations\n`);
  process.exit(problems.length ? 1 : 0);
}
