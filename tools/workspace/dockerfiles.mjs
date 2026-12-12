// Image policy: every workspace Dockerfile starts from one shared dependency stage, so a code change never
// reinstalls the dependencies and one `docker compose up --build` fetches them once, not once per image.
//
// The stage sits between two marker comments and must be byte-identical in all Dockerfiles that run pnpm.
// It copies only the files that decide the dependencies (package.json for the packageManager pin, the lock
// file, the workspace file) and runs `pnpm fetch`. A builder stage then continues FROM it, copies the tree and
// installs offline from the fetched store.
//
// Second policy, for every Dockerfile of the repository (submodules excluded, they are upstream code): a COPY or ADD
// that takes files from the build context must normalise their modes with --chmod, to a mode that lets every user
// read the files and traverse the directories. Without it the image keeps the modes of the checkout, and a clone made
// under a umask of 077 (directories 700, files 600) gives root-owned files that the unprivileged runtime user cannot
// read. A symbolic mode such as a+rX needs the Dockerfile frontend 1.14 or newer: an older frontend ignores it
// without an error, so such a file must pin a newer one in its syntax directive.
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
    .map((l) => l.trim().replace(/\s+/g, ' '))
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

// Directories that hold no Dockerfile of ours: dependencies, build output, and hidden tool state (.git, caches).
const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'coverage']);
const skippedDir = (name) => SKIPPED_DIRS.has(name) || name.startsWith('.');

function submodulePaths(root) {
  const file = join(root, '.gitmodules');
  if (!existsSync(file)) return new Set();
  const paths = [...readFileSync(file, 'utf8').matchAll(/^\s*path\s*=\s*(.+?)\s*$/gm)].map((m) => m[1]);
  return new Set(paths);
}

// Every Dockerfile of the repository (a file named Dockerfile, Dockerfile.<x> or <x>.Dockerfile), outside the
// submodules and the skipped directories, sorted by path.
export function listAllDockerfiles(root) {
  const submodules = submodulePaths(root);
  const found = [];
  const walk = (rel) => {
    const dir = rel === '' ? root : join(root, rel);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const child = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (skippedDir(entry.name) || submodules.has(child)) continue;
        walk(child);
      } else if (entry.isFile() && /^(Dockerfile(\..+)?|.+\.Dockerfile)$/.test(entry.name)) {
        found.push({ rel: child, text: readFileSync(join(root, child), 'utf8') });
      }
    }
  };
  walk('');
  return found.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

// The oldest Dockerfile frontend that applies a symbolic --chmod; older ones ignore it without an error.
const SYMBOLIC_CHMOD_MINOR = 14;

// True when the mode lets every user read the copied files and traverse the copied directories.
export function modeOpensToAll(mode) {
  if (/^[0-7]{3,4}$/.test(mode)) {
    const others = Number(mode[mode.length - 1]);
    return (others & 5) === 5;
  }
  let read = false;
  let traverse = false;
  for (const clause of mode.split(',')) {
    const m = /^([ugoa]*)([-+=])([rwxXst]*)$/.exec(clause);
    if (!m) return false;
    const [, who, op, perms] = m;
    if (who !== '' && !/[ao]/.test(who)) continue;
    const r = perms.includes('r');
    const x = /[xX]/.test(perms);
    if (op === '+') {
      read ||= r;
      traverse ||= x;
    } else if (op === '-') {
      if (r) read = false;
      if (x) traverse = false;
    } else {
      read = r;
      traverse = x;
    }
  }
  return read && traverse;
}

// The minor version pinned by `# syntax=docker/dockerfile:1.<minor>` on the first line, or null.
function pinnedFrontendMinor(text) {
  const m = /^#\s*syntax\s*=\s*docker\/dockerfile:1\.(\d+)(?:[.@\s]|$)/.exec(text);
  return m ? Number(m[1]) : null;
}

// Every COPY or ADD that takes files from the build context normalises their modes so that all users can read them.
export function checkContextCopies(rel, text) {
  const problems = [];
  let symbolic = false;
  for (const line of instructions(text)) {
    const m = /^(COPY|ADD)\s+(.*)$/i.exec(line);
    if (!m) continue;
    const flags = m[2].split(/\s+/).filter((a) => a.startsWith('--'));
    if (flags.some((f) => /^--from=/i.test(f))) continue;
    const chmod = flags.find((f) => /^--chmod=/i.test(f));
    if (!chmod) {
      problems.push({ subject: rel, message: `copies from the build context without --chmod, so the image keeps the checkout's modes: ${line}` });
      continue;
    }
    const mode = chmod.slice('--chmod='.length);
    if (!modeOpensToAll(mode)) {
      problems.push({ subject: rel, message: `--chmod=${mode} does not let every user read the files and traverse the directories: ${line}` });
    }
    if (!/^[0-7]+$/.test(mode)) symbolic = true;
  }
  if (symbolic) {
    const minor = pinnedFrontendMinor(text);
    if (minor === null || minor < SYMBOLIC_CHMOD_MINOR) {
      problems.push({
        subject: rel,
        message: `a symbolic --chmod needs "# syntax=docker/dockerfile:1.${SYMBOLIC_CHMOD_MINOR}" or newer on the first line; an older frontend ignores it`,
      });
    }
  }
  return problems;
}

// Returns the list of violations as { subject, message }.
export function checkDockerfiles(root) {
  const problems = [];
  const bad = (subject, message) => problems.push({ subject, message });
  for (const { rel, text } of listAllDockerfiles(root)) problems.push(...checkContextCopies(rel, text));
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
  process.stdout.write(
    `dockerfiles: ${listAllDockerfiles(root).length} checked for context copies, ${listDockerfiles(root).length} for the shared stage, ${problems.length} violations\n`,
  );
  process.exit(problems.length ? 1 : 0);
}
