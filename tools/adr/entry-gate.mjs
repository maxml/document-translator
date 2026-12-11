import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawn, spawnSync } from 'node:child_process';

// Entry gate: refuses files and git history that hold private material.
// Exit codes: 0 judged with no finding, 1 judged with findings, 2 cannot judge.
// Output names files, lines and rule kinds. It never prints a deny-list term.

const GENERATED = new Set([
  'node_modules', 'dist', 'build', '.cache', '__pycache__', '.venv', 'venv', '.next', 'coverage',
  '.pytest_cache', '.turbo', '.mypy_cache', '.ruff_cache', '.tox', '.nyc_output', '.nx', '.nuxt', '.svelte-kit', '.parcel-cache', '.angular',
  '.vite', '.gradle', '.terraform', '.serverless', '.docusaurus', '.sass-cache', '.eslintcache',
]);
const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
const MASK = '***';
function gitLogArgs(refs) {
  return [
    '-c', 'core.quotepath=off', 'log', '-m', '--no-renames', '--no-color', '--no-ext-diff',
    '--no-textconv', '--text', '--src-prefix=a/', '--dst-prefix=b/', '-p', '-U0', '--format=%x01%H',
    ...refs, '--',
  ];
}
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

class GateError extends Error {
  constructor(message, findings = []) {
    super(message);
    this.findings = findings;
  }
}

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

let TERMS = null;

function activeTerms() {
  if (TERMS === null || TERMS.length === 0) throw new GateError('no deny list is loaded');
  return TERMS;
}

function evenPart(buf) {
  return buf.subarray(0, buf.length - (buf.length % 2));
}

// Every text reading of the bytes that could hide a listed term.
// Proof: a UTF-16 reading encodes any char below U+0100 with a 0x00 byte, so without a NUL only terms with a wider char can match;
// the NUL-stripped latin1 reading differs from the latin1 reading only when a NUL byte exists.
function viewsOf(buf) {
  const hasNul = buf.includes(0);
  const wide = hasNul || activeTerms().some(({ term }) => /[^\u0000-ÿ]/u.test(term));
  const latin1 = buf.toString('latin1');
  const views = [buf.toString('utf8'), latin1];
  if (hasNul) views.push(latin1.replaceAll('\0', ''));
  if (wide) {
    for (const offset of [0, 1]) {
      const part = evenPart(buf.subarray(offset));
      views.push(part.toString('utf16le'), Buffer.from(part).swap16().toString('utf16le'));
    }
  }
  return [...new Set(views)];
}

let FILTER = null;
let FILTER_FOR = null;
// Pre-filter only: it may say "no term" only when the exact check would say so too.
function termFilter() {
  if (FILTER === null || FILTER_FOR !== TERMS) {
    const escaped = activeTerms().map(({ term }) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    FILTER = new RegExp(escaped.join('|'), 'iu');
    FILTER_FOR = TERMS;
  }
  return FILTER;
}

// The one place where bytes are judged: every view, every line.
function judgeBytes(buf, report) {
  const terms = activeTerms();
  const filter = termFilter();
  for (const view of viewsOf(buf)) {
    if (!view.includes('İ') && !filter.test(view)) continue;
    const lower = view.toLowerCase();
    if (!terms.some(({ term }) => lower.includes(term))) continue;
    view.split('\n').forEach((raw, index) => {
      for (const rule of ruleHits(raw.replace(/\r$/, ''), terms)) report(index + 1, rule);
    });
  }
}

function judgeName(name, report) {
  const terms = activeTerms();
  for (const view of viewsOf(Buffer.isBuffer(name) ? name : Buffer.from(name, 'utf8'))) {
    for (const rule of ruleHits(view, terms)) report(null, rule);
  }
}

function maskPath(name) {
  const lower = name.toLowerCase();
  if (lower.length !== name.length) return '(path withheld)';
  const terms = [...activeTerms()]
    .map((t) => t.term)
    .filter((t) => typeof t === 'string' && t.length > 0)
    .sort((a, b) => b.length - a.length);
  let out = '';
  let i = 0;
  while (i < name.length) {
    const t = terms.find((x) => lower.startsWith(x, i));
    if (t === undefined) {
      out += name[i];
      i += 1;
    } else {
      out += MASK;
      i += t.length;
    }
  }
  return namesTerm(out) ? '(path withheld)' : out;
}

function namesTerm(name) {
  let hit = false;
  judgeName(name, () => {
    hit = true;
  });
  return hit;
}

function addFinding(found, finding) {
  found.set(JSON.stringify([finding.commit, finding.file, finding.line, finding.rule]), finding);
}

function sortFindings(found, order) {
  return [...found.values()].sort((a, b) =>
    cmp(order.get(a.commit) ?? 0, order.get(b.commit) ?? 0) || cmp(a.file, b.file) ||
    cmp(a.line ?? 0, b.line ?? 0) || cmp(a.rule, b.rule));
}

function judgeFile(abs, rel, found) {
  let buf;
  try {
    buf = fs.readFileSync(abs);
  } catch {
    throw new GateError('a file cannot be read');
  }
  judgeBytes(buf, (line, rule) => addFinding(found, { file: rel, line, rule }));
}

function walkDirectory(abs, found, chain) {
  let real;
  let names;
  try {
    real = fs.realpathSync(abs);
    names = fs.readdirSync(abs).sort();
  } catch {
    throw new GateError('a directory cannot be read');
  }
  if (chain.has(real)) return;
  chain.add(real);
  for (const name of names) walk(path.join(abs, name), found, chain);
  chain.delete(real);
}

function walk(abs, found, chain) {
  let stat;
  try {
    stat = fs.lstatSync(abs);
  } catch {
    throw new GateError('a path cannot be read');
  }
  const rel = path.relative(process.cwd(), abs).split(path.sep).join('/');
  judgeName(rel, (line, rule) => addFinding(found, { file: rel, line, rule }));
  if (stat.isSymbolicLink()) {
    let text;
    try {
      text = fs.readlinkSync(abs, { encoding: 'buffer' });
    } catch {
      throw new GateError('a link cannot be read');
    }
    judgeBytes(text, (line, rule) => addFinding(found, { file: rel, line, rule }));
  }
  if (hasGeneratedSegment(rel)) {
    addFinding(found, { file: rel, line: null, rule: 'generated-output' });
    return;
  }
  if (stat.isSymbolicLink()) {
    try {
      stat = fs.statSync(abs);
    } catch {
      return;
    }
  }
  if (stat.isDirectory()) walkDirectory(abs, found, chain);
  else if (stat.isFile()) judgeFile(abs, rel, found);
  else throw new GateError('a path is neither a file nor a directory');
}

function judgeTree(args) {
  const found = new Map();
  for (const arg of args) walk(path.resolve(arg), found, new Set());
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

function gitOut(args, message) {
  const r = spawnSync('git', args, { cwd: process.cwd(), encoding: 'buffer', maxBuffer: 1 << 30 });
  if (r.error || r.status !== 0) throw new GateError(message);
  return r.stdout;
}

function linesOf(buf) {
  const lines = [];
  let start = 0;
  while (start < buf.length) {
    let end = buf.indexOf(0x0a, start);
    if (end === -1) end = buf.length;
    lines.push(buf.subarray(start, end));
    start = end + 1;
  }
  return lines;
}

function judgeCommitObjects(found, refs) {
  const out = gitOut(['-c', 'core.quotepath=off', 'log', ...refs, '--no-color', '-s', '--format=raw', '--'], 'git log failed');
  const record = /^commit ([0-9a-f]{64}|[0-9a-f]{40})(?![0-9a-f])/;
  const starts = [];
  let offset = 0;
  for (const line of linesOf(out)) {
    const m = record.exec(line.subarray(0, 80).toString('latin1'));
    if (m !== null) starts.push({ offset, sha: m[1] });
    else if (starts.length === 0) throw new GateError('the output of git log cannot be parsed');
    offset += line.length + 1;
  }
  starts.forEach(({ offset: from, sha }, index) => {
    const to = index + 1 < starts.length ? starts[index + 1].offset : out.length;
    judgeBytes(out.subarray(from, to), (line, rule) => {
      addFinding(found, { file: 'commit-object', line, rule, commit: sha });
    });
  });
}

function judgeTags(found, type, objectname) {
  let kind = type;
  let sha = objectname;
  for (let level = 0; kind === 'tag'; level += 1) {
    if (level >= 50) throw new GateError('a tag chain is too deep to judge');
    const obj = gitOut(['cat-file', 'tag', sha], 'git cat-file failed');
    judgeBytes(obj, (line, rule) => {
      addFinding(found, { file: 'tag-object', line, rule, commit: sha });
    });
    const header = obj.toString('latin1').split('\n\n')[0].split('\n');
    const inner = header.find((l) => /^object [0-9a-f]{40,64}$/.test(l));
    const innerType = header.find((l) => /^type \S+$/.test(l));
    if (inner === undefined || innerType === undefined) throw new GateError('a tag object cannot be parsed');
    sha = inner.slice(7);
    kind = innerType.slice(5);
  }
  if (kind !== 'commit') throw new GateError('a ref points to an object that cannot be judged');
}

function checkRefs(refs) {
  for (const ref of refs) {
    if (ref === '' || ref.startsWith('-')) throw new GateError('a named ref cannot be judged');
    const r = spawnSync('git', ['rev-parse', '--verify', '--quiet', ref], { cwd: process.cwd(), encoding: 'buffer' });
    if (r.error || r.status !== 0) throw new GateError('a named ref does not resolve');
  }
}

function judgeRefs(found, refs) {
  for (const ref of refs) {
    const sha = gitOut(['rev-parse', '--verify', ref], 'git rev-parse failed').toString('latin1').trim();
    if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new GateError('a ref cannot be parsed');
    const full = gitOut(['rev-parse', '--symbolic-full-name', ref], 'git rev-parse failed').toString('latin1').trim();
    const names = [ref];
    if (full !== '') names.push(Buffer.from(full, 'latin1'));
    for (const name of names) {
      judgeName(name, (_line, rule) => {
        addFinding(found, { file: 'ref-name', line: null, rule, commit: sha });
      });
    }
    const type = gitOut(['cat-file', '-t', sha], 'git cat-file failed').toString('latin1').trim();
    if (type === 'tag') judgeTags(found, 'tag', sha);
  }
}

async function judgeHistory(refs) {
  assertFullClone();
  checkRefs(refs);
  const found = new Map();
  const order = new Map();
  const state = { commit: '', file: '', header: false, next: 0, bad: false };
  const flag = () => {
    if (hasGeneratedSegment(state.file)) {
      addFinding(found, { file: state.file, line: null, rule: 'generated-output', commit: state.commit });
    }
  };
  const judgeFileName = (name) => {
    judgeName(name, (line, rule) => {
      addFinding(found, { file: state.file, line, rule, commit: state.commit });
    });
  };
  const feed = (raw) => {
    const line = raw.toString('utf8');
    if (line.startsWith('\x01')) {
      state.commit = line.slice(1);
      if (!order.has(state.commit)) order.set(state.commit, order.size);
      state.header = false;
    } else if (line.startsWith('diff --git ')) {
      const name = headerPath(line);
      const bytes = headerPath(raw.toString('latin1'));
      state.bad = state.bad || name === null || bytes === null;
      state.file = name ?? '';
      state.header = true;
      if (bytes !== null) judgeFileName(Buffer.from(bytes, 'latin1'));
    } else if (line.startsWith('@@')) {
      const m = HUNK.exec(line);
      state.bad = state.bad || m === null;
      state.next = m === null ? 0 : Number(m[1]);
      state.header = false;
    } else if (state.header) {
      if (line.startsWith('new file mode')) flag();
      if (line.startsWith('+++ b/')) {
        state.file = line.slice(6).replace(/\t$/, '');
        judgeFileName(raw.subarray(6, raw[raw.length - 1] === 0x09 ? raw.length - 1 : raw.length));
        flag();
      } else if (line.startsWith('+++ ') && line !== '+++ /dev/null') {
        state.bad = true;
      }
    } else if (raw[0] === 0x2b) {
      judgeBytes(raw.subarray(1), (_line, rule) => {
        addFinding(found, { file: state.file, line: state.next, rule, commit: state.commit });
      });
      state.next += 1;
    }
  };
  const child = spawn('git', gitLogArgs(refs), { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'ignore'] });
  const exited = new Promise((resolve) => {
    child.on('error', () => resolve(-1));
    child.on('close', (code) => resolve(code ?? -1));
  });
  let rest = Buffer.alloc(0);
  child.stdout.on('data', (chunk) => {
    try {
      const data = Buffer.concat([rest, chunk]);
      let start = 0;
      let end;
      while ((end = data.indexOf(0x0a, start)) !== -1) {
        feed(data.subarray(start, end));
        start = end + 1;
      }
      rest = data.subarray(start);
    } catch {
      state.bad = true;
    }
  });
  const code = await exited;
  if (rest.length > 0) feed(rest);
  if (code !== 0) throw new GateError('git log failed');
  if (state.bad) throw new GateError('the output of git log cannot be parsed');
  judgeCommitObjects(found, refs);
  judgeRefs(found, refs);
  return sortFindings(found, order);
}

async function run(argv) {
  const options = argv.filter((a) => a.startsWith('--'));
  const paths = argv.filter((a) => !a.startsWith('--'));
  if (options.some((o) => o !== '--json' && o !== '--history' && !o.startsWith('--ref='))) throw new GateError('unknown option; usage: entry-gate.mjs [--json] [--history] [--ref=NAME] <paths...>');
  const history = options.includes('--history');
  const refOptions = options.filter((o) => o.startsWith('--ref='));
  if (refOptions.length > 0 && !history) throw new GateError('--ref needs --history');
  const refs = refOptions.map((o) => o.slice(o.indexOf('=') + 1));
  if (refs.length === 0) refs.push('HEAD');
  if (history && paths.length > 0) throw new GateError('path arguments are not allowed with --history');
  if (!history && paths.length === 0) throw new GateError('at least one path is required');
  const listPath = process.env.ENTRY_DENY_LIST;
  if (!listPath) throw new GateError('ENTRY_DENY_LIST is not set');
  TERMS = loadTerms(listPath);
  const findings = history ? await judgeHistory(refs) : judgeTree(paths);
  if (findings.some((f) => namesTerm(f.file))) {
    throw new GateError('a finding names a path that holds a deny list term', findings.map((f) => ({ ...f, file: maskPath(f.file) })));
  }
  return findings;
}

function emit(json, findings, error, shown) {
  if (json) {
    const body = error === null ? { ok: findings.length === 0, findings } : { ok: false, error, findings: shown };
    process.stdout.write(`${JSON.stringify(body)}\n`);
  } else if (error !== null) {
    process.stderr.write(`error: ${error}\n`);
    for (const f of shown) {
      const where = f.line === null ? f.file : `${f.file}:${f.line}`;
      const commit = f.commit === undefined ? '' : ` ${f.commit.slice(0, 12)}`;
      process.stderr.write(`${where} ${f.rule}${commit}\n`);
    }
  } else if (findings.length === 0) {
    process.stdout.write('entry gate: no findings\n');
  } else {
    for (const f of findings) {
      const where = f.line === null ? f.file : `${f.file}:${f.line}`;
      const commit = f.commit === undefined ? '' : ` ${f.commit.slice(0, 12)}`;
      process.stdout.write(`${where} ${f.rule}${commit}\n`);
    }
  }
}

async function main() {
  process.exitCode = 2;
  const argv = process.argv.slice(2);
  let findings = [];
  let error = null;
  let shown = [];
  try {
    findings = await run(argv);
  } catch (e) {
    error = e instanceof GateError ? e.message : 'the gate failed unexpectedly';
    if (e instanceof GateError) shown = e.findings;
  }
  emit(argv.includes('--json'), findings, error, shown);
  process.exitCode = error !== null ? 2 : findings.length > 0 ? 1 : 0;
}

main().catch(() => {
  process.exitCode = 2;
});
