import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const USAGE = 'Usage: node tools/workspace/check.mjs --documents [--root <dir>] [--history]';

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    const detail = result.stderr?.trim();
    console.error(`documents: git ${args[0]} failed${detail ? `: ${detail}` : ''}`);
    return null;
  }
  return result.stdout;
}

function compileGlob(pattern) {
  let source = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (char === '*') {
      if (pattern[i + 1] === '*') {
        source += '.*';
        i += 1;
      } else {
        source += '[^/]*';
      }
    } else {
      if ('\\^$+?.()|{}[]'.includes(char)) source += '\\';
      source += char;
    }
  }
  if (pattern.endsWith('/')) source += '.*';
  return new RegExp(`^${source}$`);
}

function readTickets(root) {
  const backlog = join(root, 'docs', 'backlog');
  const ids = new Set();
  const patterns = [];
  let files;
  try {
    files = readdirSync(backlog, { withFileTypes: true });
  } catch {
    return { ids, patterns };
  }

  for (const file of files) {
    const match = file.name.match(/^(DT-\d+)-.*\.md$/);
    if (!match || !file.isFile()) continue;
    ids.add(match[1]);
    let text;
    try {
      text = readFileSync(join(backlog, file.name), 'utf8');
    } catch {
      continue;
    }
    const lines = text.split(/\r?\n/);
    if (lines[0] !== '---') continue;
    const end = lines.indexOf('---', 1);
    if (end === -1) continue;
    const ownsLine = lines.slice(1, end).find((line) => /^owns:\s*\[[^\]]*\]\s*$/.test(line));
    const owns = ownsLine?.match(/^owns:\s*\[([^\]]*)\]\s*$/);
    if (!owns) continue;
    for (const entry of owns[1].split(',')) {
      const pattern = entry.trim();
      if (pattern) patterns.push(compileGlob(pattern));
    }
  }
  return { ids, patterns };
}

function isAllowed(path, ids, patterns) {
  if (path === 'docs/Stark_Future_SE_Assessment.md') return true;
  if (path.startsWith('docs/backlog/')) return true;
  const ticketDocument = path.match(/^docs\/(?:decisions|prompts)\/(DT-\d+)\.md$/);
  if (ticketDocument && ids.has(ticketDocument[1])) return true;
  const samplePath = path.match(/^docs\/sample-paths\/(DT-\d+)\.json$/);
  if (samplePath && ids.has(samplePath[1])) return true;
  return patterns.some((pattern) => pattern.test(path));
}

function splitPaths(output) {
  return output.split('\0').filter(Boolean);
}

export function runDocuments(args) {
  let root = process.cwd();
  let history = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--documents') continue;
    if (arg === '--history') {
      history = true;
      continue;
    }
    if (arg === '--root' && i + 1 < args.length && !args[i + 1].startsWith('--')) {
      root = args[i + 1];
      i += 1;
      continue;
    }
    console.error(USAGE);
    return 2;
  }
  root = resolve(root);

  if (history) {
    const shallow = git(root, ['rev-parse', '--is-shallow-repository']);
    if (shallow === null) return 2;
    if (shallow.trim() === 'true') {
      console.error('documents: --history refuses a shallow clone, fetch the full history first');
      return 2;
    }
    const tickets = readTickets(root);
    const output = git(root, ['log', '--diff-filter=A', '--name-only', '--format=', '-z', '--', 'memory', 'docs']);
    if (output === null) return 2;
    const added = [...new Set(splitPaths(output))];
    let violations = false;
    for (const path of added) {
      if (!isAllowed(path, tickets.ids, tickets.patterns)) {
        console.error(`documents: ${path}: added in history, no ticket owns this path`);
        violations = true;
      }
    }
    if (violations) return 1;
    console.log(`history: ${added.length} paths ever added under memory and docs, all owned`);
    return 0;
  }

  const output = git(root, ['ls-files', '-z', '--', 'memory', 'docs']);
  if (output === null) return 2;
  const tracked = splitPaths(output);
  const tickets = readTickets(root);
  const decisionTracked = new Set(tracked);
  let violations = false;
  for (const path of tracked) {
    if (!isAllowed(path, tickets.ids, tickets.patterns)) {
      console.error(`documents: ${path}: no ticket owns this path`);
      violations = true;
    }
    if (path.startsWith('memory/') && !decisionTracked.has('docs/decisions/DT-094.md')) {
      console.error(`documents: ${path}: memory/ is created only after docs/decisions/DT-094.md exists`);
      violations = true;
    }
  }
  if (violations) return 1;
  console.log(`documents: ${tracked.length} paths under memory and docs, all owned`);
  return 0;
}
