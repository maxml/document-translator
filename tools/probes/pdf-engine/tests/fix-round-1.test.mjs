import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RANGES = fileURLToPath(new URL('../ranges.sh', import.meta.url));
const FAKES = fileURLToPath(new URL('./review-fakes/', import.meta.url));
const OWN = fileURLToPath(new URL('./fix-fakes/', import.meta.url));
const ROOT = fileURLToPath(new URL('..', import.meta.url));

function runRanges(extraEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'fix-ranges-'));
  try {
    const bin = join(dir, 'bin');
    const fixtures = join(dir, 'fixtures');
    for (const d of [bin, join(dir, 'state'), fixtures, join(dir, 'out'), join(dir, 'samples'), join(dir, 'work')]) mkdirSync(d);
    for (const name of ['pdfinfo', 'pdftotext']) { copyFileSync(join(FAKES, name), join(bin, name)); chmodSync(join(bin, name), 0o755); }
    copyFileSync(join(OWN, 'docker'), join(bin, 'docker')); chmodSync(join(bin, 'docker'), 0o755);
    writeFileSync(join(fixtures, 'paper.pdf'), Array.from({ length: 9 }, (_, i) => `Page ${i + 1} source`).join('\n') + '\n');
    const r = spawnSync('bash', [RANGES], { encoding: 'utf8', timeout: 180000, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, LC_ALL: 'C.UTF-8', FAKE_STATE: join(dir, 'state'), FAKE_TRANSLATE: '1', FAKE_WORD: '\u0441\u0442\u043e\u0440\u0456\u043d\u043a\u0430', FAKE_KILLED_PDF: '0', PROBE_FIXTURES: fixtures, PROBE_OUT: join(dir, 'out'), PROBE_SAMPLES: join(dir, 'samples'), PROBE_WORK: join(dir, 'work'), PROBE_MODELS_VOLUME: 'fake-models', PROBE_SKIP_LOAD_WAIT: '1', ...extraEnv } });
    let rows = '';
    try { rows = readFileSync(join(dir, 'out', 'ranges.txt'), 'utf8'); } catch { rows = ''; }
    return { status: r.status, rows, stderr: r.stderr };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('ranges timing control', () => {
  const r = runRanges();
  assert.equal(r.status, 0, r.stderr);
  const repeats = r.rows.match(/^timing_repeat: n=/gm) || [];
  assert.equal(repeats.length, 3, r.stderr);
  assert.deepEqual([...r.rows.matchAll(/^timing_repeat: n=(\d+)\b(?=.*\bwhole_s=[0-9.]+)(?=.*\branges_s=[0-9.]+)(?=.*\bratio=[0-9.]+)/gm)].map((m) => m[1]), ['1', '2', '3'], r.stderr);
  assert.match(r.rows, /^timing_summary: repeats=3 ratio_min=[0-9.]+ ratio_max=[0-9.]+ load_min=[0-9.]+ load_max=[0-9.]+$/m, r.stderr);
  assert.match(r.rows, /^translated_pages: whole=9 merged=9$/m, r.stderr);
});

test('cache rows gate the exit code', () => {
  const r = runRanges({ FAKE_STARTS_CACHE2: '20' });
  assert.notEqual(r.status, 0, r.stderr);
  assert.match(r.rows, /^engine_cache: /m, r.stderr);
});

test('translated page rule is shared with egress', () => {
  const lib = readFileSync(join(ROOT, 'lib.sh'), 'utf8');
  const ranges = readFileSync(join(ROOT, 'ranges.sh'), 'utf8');
  const egress = readFileSync(join(ROOT, 'egress.sh'), 'utf8');
  const translated = lib.match(/(?:function\s+)?translated_pages\s*\(\s*\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(translated, 'lib.sh must define translated_pages');
  assert.match(translated[1], /pdftotext/);
  assert.match(translated[1], /0400/);
  assert.match(ranges, /\btranslated_pages\b/);
  assert.match(egress, /\btranslated_pages\b/);
  assert.ok(egress.split('output_translated_pages').length - 1 >= 2);
  const gate = egress.split('\n').find((line) => line.includes('output was not translated'));
  assert.ok(gate && /fail=1/.test(gate) && /== 0/.test(gate), 'egress.sh must fail when an output has no translated page');
});

test('identity rows gate timeout and attempt records', () => {
  const source = readFileSync(join(ROOT, 'identity.sh'), 'utf8');
  const rows = source.match(/rows=\(([\s\S]*?)\)\nfor re/);
  assert.ok(rows, 'identity.sh must define rows');
  for (const text of ['attempts_per_string=3', 'engine_exit_code=0', 'output_text_after_timeout=source text kept', 'output_pdf_after_timeout=present']) {
    assert.match(rows[1], new RegExp(`["'][^"'\\n]*${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^"'\\n]*["']`));
  }
});

test('committed output records timing and translated pages', () => {
  const rows = readFileSync(join(ROOT, 'output', 'ranges.txt'), 'utf8');
  const repeats = rows.match(/^timing_repeat: n=/gm) || [];
  assert.equal(repeats.length, 3);
  assert.match(rows, /^timing_summary: repeats=3\b/m);
  for (const line of rows.split('\n').filter((line) => line.startsWith('timing_repeat: '))) {
    const m = line.match(/n=(\d+).*whole_s=([0-9.]+).*ranges_s=([0-9.]+).*ratio=([0-9.]+)/);
    assert.ok(m, `timing row has numeric fields: ${line}`);
    assert.ok(Math.abs(Number(m[4]) - Number(m[3]) / Number(m[2])) <= 0.011, `ratio matches timing values: ${line}`);
  }
  const egress = readFileSync(join(ROOT, 'output', 'egress.txt'), 'utf8');
  for (const kind of ['internal', 'open']) {
    const m = egress.match(new RegExp(`^${kind} output_translated_pages=(\\d+)$`, 'm'));
    assert.ok(m && Number(m[1]) >= 1, `${kind} output must contain translated pages`);
  }
  assert.match(rows, /^killed: output_pdfs=0$/m);
});

test('record wording and comparison header', () => {
  const repo = join(ROOT, '..', '..', '..');
  for (const file of ['docs/adr/0023-pdf-engine.md', 'docs/research/pdf/README.md', 'docs/decisions/DT-014.md']) {
    const text = readFileSync(join(repo, file), 'utf8');
    for (const phrase of ['not faster', 'longer real paper', 'earlier run observed 59', 'half an hour', 'translated normally', 'no run of ours supports a preference']) {
      assert.equal(text.includes(phrase), false, `${file} contains disallowed wording: ${phrase}`);
    }
  }
  const header = readFileSync(join(ROOT, 'helpers', 'compare-pdfs.mjs'), 'utf8').split('\n').slice(0, 6).join('\n');
  assert.ok(!/page counts match/i.test(header) || /text/i.test(header), 'comparison header must qualify matching page counts with text');
});
