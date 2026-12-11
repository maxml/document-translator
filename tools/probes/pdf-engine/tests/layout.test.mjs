import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPTS = ['placeholders.sh', 'egress.sh', 'ranges.sh', 'bad-input.sh', 'identity.sh', 'run.sh'];
const ENGINE_DIGEST = 'sha256:d7ff3755f8ae93a7d42a655ce228722990dbdddd5eaff7ea86ee8a3fb80bf453';
const TRANSLATOR_DIGEST = 'sha256:6cf78d417741c979a12ba4f9731284b1e66066dc090c8c810174a442e0926ba2';

function walk(dir, skip = []) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (skip.includes(name)) continue;
    if (statSync(p).isDirectory()) out.push(...walk(p, skip));
    else out.push(p);
  }
  return out;
}

const text = (f) => readFileSync(f, 'utf8');
const shell = ['lib.sh', ...SCRIPTS].map((n) => path.join(root, n));

test('the five scripts, the runner and the shared library exist and the scripts are executable', () => {
  for (const f of shell) assert.ok(existsSync(f), f);
  for (const n of SCRIPTS) assert.ok(statSync(path.join(root, n)).mode & 0o111, `${n} is not executable`);
});

test('both images are named by digest and the digests are the pinned ones', () => {
  const lib = text(path.join(root, 'lib.sh'));
  assert.ok(lib.includes(ENGINE_DIGEST));
  assert.ok(lib.includes(TRANSLATOR_DIGEST));
  for (const f of shell) assert.doesNotMatch(text(f), /pdfmathtranslate-next:\d|libretranslate:v?\d/, f);
});

test('no path of the machine that built the probe is in a probe file', () => {
  for (const f of walk(root, ['tests']).filter((p) => !p.endsWith('.pdf'))) {
    assert.doesNotMatch(text(f).replaceAll('/home/libretranslate/', ''), /\/home\/|\/Users\/|~\//, f);
  }
});

test('nothing is stopped or removed by name or pattern', () => {
  for (const f of shell) {
    const t = text(f);
    assert.doesNotMatch(t, /\bpkill\b|\bkillall\b|pgrep|docker\s+(system|container|image|volume|network)\s+prune|docker\s+ps[^\n]*xargs/, f);
  }
});

test('every script sources the library, which records ids and removes by id', () => {
  for (const n of SCRIPTS.slice(0, 5)) assert.match(text(path.join(root, n)), /source .*lib\.sh|\. .*lib\.sh/, n);
  const lib = text(path.join(root, 'lib.sh'));
  assert.match(lib, /trap /);
  assert.match(lib, /ids\.txt|IDS_FILE/);
});

test('committed output files are ASCII, and text in another language is only under samples', () => {
  for (const dir of ['output']) {
    const d = path.join(root, dir);
    if (!existsSync(d)) continue;
    for (const f of walk(d)) assert.match(text(f), /^[\x00-\x7f]*$/, f);
  }
});

test('no pipeline ends in a command that quits early, because pipefail turns the writer SIGPIPE into exit 141', () => {
  const early = /\|\s*(head\b|grep\b[^|\n]*\s-[A-Za-z]*m\s*\d|sed\b[^|\n]*\bq\b\s*[};']|sed\b[^|\n]*;q\b)/;
  for (const f of shell) {
    text(f).split('\n').forEach((line, i) => {
      assert.ok(!early.test(line), `${path.basename(f)}:${i + 1} ends a pipeline in an early-exit command: ${line.trim()}`);
    });
  }
});

test('the fixtures the scripts name are committed', () => {
  for (const n of ['paper.pdf', 'short.pdf', 'tiny.pdf']) assert.ok(existsSync(path.join(root, 'fixtures', n)), n);
});
