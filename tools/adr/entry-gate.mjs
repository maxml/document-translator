import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawn, spawnSync } from 'node:child_process';

// Entry gate: refuses files and git history that hold private material.
// Exit codes: 0 judged with no finding, 1 judged with findings, 2 cannot judge.
// Output names files, lines and rule kinds. It never prints a deny-list term.

const GENERATED = new Set(['node_modules', 'dist', 'build', '.cache', '__pycache__']);
const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
const GIT_LOG = [
  '-c', 'core.quotepath=off', 'log', '--all', '--no-renames', '--no-color', '--no-ext-diff',
  '--no-textconv', '--text', '--src-prefix=a/', '--dst-prefix=b/', '-p', '-U0', '--format=%x01%H',
];
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

class GateError extends Error {}

function isGeneratedSegment(name) {
  return GENERATED.has(name);
}

function hasGeneratedSegment(rel) {
  return rel.split('/').some(isGeneratedSegment);
}

function loadTerms(listPath) {
  let text;
  try {
    text = fs.readFileSync(listPath, 'utf8');
  } catch {
    throw new GateError('the deny list file cannot be read');
  }
  const terms = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '').trim();
    if (line === '' || line.startsWith('#')) continue;
    const term = line.toLowerCase();
    const rule = term[0] === '/' || term[0] === '~' ? 'machine-path' : 'private-name';
    terms.push({ term, rule });
  }
  if (terms.length === 0) throw new GateError('the deny list holds no term');
  return terms;
}

function ruleHits(line, terms) {
  const lower = line.toLowerCase();
  const rules = new Set();
  for (const { term, rule } of terms) {
    if (lower.includes(term)) rules.add(rule);
  }
  return [...rules].sort();
}

function addFinding(found, finding) {
  found.set(JSON.stringify([finding.commit, finding.file, finding.line, finding.rule]), finding);
}

function sortFindings(found, order) {
  return [...found.values()].sort((a, b) =>
    cmp(order.get(a.commit) ?? 0, order.get(b.commit) ?? 0) || cmp(a.file, b.file) ||
    cmp(a.line ?? 0, b.line ?? 0) || cmp(a.rule, b.rule));
}

function judgeFile(abs, rel, terms, found) {
  let text;
  try {
    text = fs.readFileSync(abs, 'utf8');
  } catch {
    throw new GateError('a file cannot be read');
  }
  text.split('\n').forEach((raw, index) => {
    for (const rule of ruleHits(raw.replace(/\r$/, ''), terms)) {
      addFinding(found, { file: rel, line: index + 1, rule });
    }
  });
}

function walk(abs, terms, found) {
  let stat;
  try {
    stat = fs.lstatSync(abs);
  } catch {
    throw new GateError('a path cannot be read');
  }
  if (stat.isSymbolicLink()) return;
  const rel = path.relative(process.cwd(), abs).split(path.sep).join('/');
  if (hasGeneratedSegment(rel)) {
    addFinding(found, { file: rel, line: null, rule: 'generated-output' });
  } else if (stat.isDirectory()) {
    let names;
    try {
      names = fs.readdirSync(abs).sort();
    } catch {
      throw new GateError('a directory cannot be read');
    }
    for (const name of names) walk(path.join(abs, name), terms, found);
  } else if (stat.isFile()) {
    judgeFile(abs, rel, terms, found);
  } else {
    throw new GateError('a path is neither a file nor a directory');
  }
}

function judgeTree(args, terms) {
  const found = new Map();
  for (const arg of args) walk(path.resolve(arg), terms, found);
  return sortFindings(found, new Map());
}

function assertFullClone() {
  const r = spawnSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: process.cwd(), encoding: 'utf8' });
  if (r.error || r.status !== 0) throw new GateError('git cannot report the state of the repository');
  const answer = r.stdout.trim();
  if (answer === 'true') throw new GateError('a shallow clone cannot be judged; a full clone is needed');
  if (answer !== 'false') throw new GateError('the shallow state of the repository is unknown');
}

// A diff header reads "diff --git a/X b/X" because renames are off, so X is recovered by length.
function headerPath(line) {
  const rest = line.slice('diff --git '.length);
  const n = (rest.length - 5) / 2;
  const name = rest.slice(2, 2 + n);
  const ok = Number.isInteger(n) && n > 0 && rest.startsWith('a/') && rest.slice(2 + n) === ` b/${name}`;
  return ok ? name : null;
}

async function judgeHistory(terms) {
  assertFullClone();
  const found = new Map();
  const order = new Map();
  const state = { commit: '', file: '', header: false, next: 0, bad: false };
  const flag = () => {
    if (hasGeneratedSegment(state.file)) {
      addFinding(found, { file: state.file, line: null, rule: 'generated-output', commit: state.commit });
    }
  };
  const feed = (line) => {
    if (line.startsWith('\x01')) {
      state.commit = line.slice(1);
      order.set(state.commit, order.size);
      state.header = false;
    } else if (line.startsWith('diff --git ')) {
      const name = headerPath(line);
      state.bad = state.bad || name === null;
      state.file = name ?? '';
      state.header = true;
    } else if (line.startsWith('@@')) {
      const m = HUNK.exec(line);
      state.bad = state.bad || m === null;
      state.next = m === null ? 0 : Number(m[1]);
      state.header = false;
    } else if (state.header) {
      if (line.startsWith('new file mode')) flag();
      if (line.startsWith('+++ b/')) {
        state.file = line.slice(6).replace(/\t$/, '');
        flag();
      } else if (line.startsWith('+++ ') && line !== '+++ /dev/null') {
        state.bad = true;
      }
    } else if (line.startsWith('+')) {
      for (const rule of ruleHits(line.slice(1), terms)) {
        addFinding(found, { file: state.file, line: state.next, rule, commit: state.commit });
      }
      state.next += 1;
    }
  };
  const child = spawn('git', GIT_LOG, { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'ignore'] });
  const exited = new Promise((resolve) => {
    child.on('error', () => resolve(-1));
    child.on('close', (code) => resolve(code ?? -1));
  });
  let rest = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    const parts = (rest + chunk).split('\n');
    rest = parts.pop();
    for (const part of parts) feed(part);
  });
  const code = await exited;
  if (rest !== '') feed(rest);
  if (code !== 0) throw new GateError('git log failed');
  if (state.bad) throw new GateError('the output of git log cannot be parsed');
  return sortFindings(found, order);
}

async function run(argv) {
  const options = argv.filter((a) => a.startsWith('--'));
  const paths = argv.filter((a) => !a.startsWith('--'));
  if (options.some((o) => o !== '--json' && o !== '--history')) throw new GateError('unknown option; usage: entry-gate.mjs [--json] [--history] <paths...>');
  const history = options.includes('--history');
  if (history && paths.length > 0) throw new GateError('path arguments are not allowed with --history');
  if (!history && paths.length === 0) throw new GateError('at least one path is required');
  const listPath = process.env.ENTRY_DENY_LIST;
  if (!listPath) throw new GateError('ENTRY_DENY_LIST is not set');
  const terms = loadTerms(listPath);
  const findings = history ? await judgeHistory(terms) : judgeTree(paths, terms);
  if (findings.some((f) => ruleHits(f.file, terms).length > 0)) {
    throw new GateError('a finding names a path that holds a deny list term; rename that path');
  }
  return findings;
}

function emit(json, findings, error) {
  if (json) {
    const body = error === null ? { ok: findings.length === 0, findings } : { ok: false, error, findings: [] };
    process.stdout.write(`${JSON.stringify(body)}\n`);
  } else if (error !== null) {
    process.stderr.write(`error: ${error}\n`);
  } else if (findings.length === 0) {
    process.stdout.write('entry gate: no findings\n');
  } else {
    for (const f of findings) {
      process.stdout.write(f.line === null ? `${f.file} ${f.rule}\n` : `${f.file}:${f.line} ${f.rule}\n`);
    }
  }
}

async function main() {
  process.exitCode = 2;
  const argv = process.argv.slice(2);
  let findings = [];
  let error = null;
  try {
    findings = await run(argv);
  } catch (e) {
    error = e instanceof GateError ? e.message : 'the gate failed unexpectedly';
  }
  emit(argv.includes('--json'), findings, error);
  process.exitCode = error !== null ? 2 : findings.length > 0 ? 1 : 0;
}

main().catch(() => {
  process.exitCode = 2;
});
