import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chrf, percentile } from './chrf.mjs';
import { ledgerSql, parseLedgerRows } from './ledger-sql.mjs';
import { summarize as summarizeRaw } from './summary.mjs';

const run = promisify(execFile);
const root = process.cwd();
const measure = join(root, 'tools/eval/measure.mjs');
const meta = { path: 'test', latencyDefinition: 'test' };

// The golden set is the only authority for a document's source and reference, so a summary cannot be built without
// it. The unit tests below build a golden entry for each row they pass, unless they hand in their own.
const goldenOf = (rows) => new Map(rows.map((r) => [r.name, { source: r.source, reference: r.reference }]));
const summarize = (rows, m = meta) => summarizeRaw(rows, { golden: goldenOf(rows), ...m });

// Runs the command and returns its exit code with the output, whether it passed or not.
async function exec(args) {
  try {
    const out = await run('node', [measure, ...args], { timeout: 30000 });
    return { code: 0, ...out };
  } catch (error) {
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}

describe('chrF', () => {
  it('scores identical text 100 and disjoint text 0, ignoring whitespace', () => {
    expect(chrf('Привіт, світе', 'Привіт,   світе')).toBe(100);
    expect(chrf('abcdef', 'xyzxyz')).toBe(0);
  });

  it('gives a partly matching text a score between the two, and recall weighs more than precision', () => {
    const half = chrf('abcdef', 'abcdefghijkl');
    const inverse = chrf('abcdefghijkl', 'abcdef');
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(100);
    expect(half).toBeLessThan(inverse);
  });

  it('agrees with the values sacrebleu 2.6.0 gave for two pairs (to one decimal)', () => {
    expect(chrf('Читальна зала буде зачинена з 14 січня', 'Читальна зала буде зачинена з 14 по 18 січня 2027 року')).toBeCloseTo(68.8055, 1);
    expect(chrf('The cat sat on the mat', 'A cat sits on a mat today')).toBeCloseTo(21.462, 1);
  });

  it('does not score a decomposed letter differently from the composed one', () => {
    const composed = 'Йому видали книжки, які він не повертав';
    expect(chrf(composed.normalize('NFD'), composed)).toBe(100);
    expect(composed.normalize('NFD')).not.toBe(composed);
  });
});

describe('percentile', () => {
  it('is the nearest rank, so the p95 of seven values is the largest and the p50 the fourth', () => {
    const values = [5, 1, 7, 3, 2, 6, 4];
    expect(percentile(values, 50)).toBe(4);
    expect(percentile(values, 95)).toBe(7);
    expect(percentile([], 50)).toBeNull();
  });
});

describe('summarize', () => {
  const row = (over) => ({ name: 'a', state: 'succeeded', latencyMs: 10, hypothesis: 'abc', reference: 'abc', source: 'xyz', jobId: null, ledger: null, ...over });
  const stage = (name, costMicros, unknown = 0, attempts = 2) => ({ stage: name, attempts, costMicros, unknownCostAttempts: unknown, possiblyPaidAttempts: 0, possiblyPaidMicros: 0 });

  it('marks cost and the improvement stage as not measured when no ledger was read, and does not invent a number', () => {
    const s = summarize([row({})], meta);
    expect(s.cost.status).toBe('not measured');
    expect(s.improvement_stage).toMatch(/^not measured/);
  });

  it('counts a failed document as a failure and leaves it out of quality and latency', () => {
    const s = summarize([row({}), row({ name: 'b', state: 'failed', latencyMs: 99999, hypothesis: '' })], meta);
    expect(s.succeeded).toBe(1);
    expect(s.failed).toBe(1);
    expect(s.latency_ms.sample_size).toBe(1);
    expect(s.latency_ms.p95).toBe(10);
  });

  it('counts a job that succeeded with an empty output as a failure, not as a fast zero-quality success', () => {
    const s = summarize([row({}), row({ name: 'b', latencyMs: 1, hypothesis: '  \n' })], meta);
    expect(s.succeeded).toBe(1);
    expect(s.failures).toEqual({ empty_output: 1 });
    expect(s.latency_ms.p50).toBe(10);
  });

  it('reports the score of the untranslated input beside the score, and says when the output is no better than it', () => {
    const copied = summarize([row({ source: 'Hello world', hypothesis: 'Hello world', reference: 'Привіт світе' })], meta);
    expect(copied.ok).toBe(false);
    expect(copied.quality.score).toBeNull();
    expect(copied.quality.above_copy_baseline).toBeNull();
    const translated = summarize([row({ source: 'Hello world', hypothesis: 'Привіт, світе', reference: 'Привіт світе' })], meta);
    expect(translated.ok).toBe(true);
    expect(translated.quality.copy_baseline).toBeLessThan(translated.quality.score);
    expect(translated.quality.above_copy_baseline).toBe(true);
  });

  describe('one document cannot carry the others (D-1)', () => {
    const SRC = 'Maintenance notice\nThe reading room will be closed from 14 January.\nPlease return books early.\nThank you.';
    const REF = 'Повідомлення про роботи\nЧитальна зала буде зачинена з 14 січня.\nБудь ласка, поверніть книжки раніше.\nДякуємо.';
    const doc = (name, hypothesis, over = {}) => row({ name, source: SRC, reference: REF, hypothesis, ...over });
    const three = (second) => [doc('a', REF), doc('b', second), doc('c', REF)];
    const problemOf = (s, name) => s.problems.find((p) => p.document === name);

    it('accepts three documents that are each translated', () => {
      const s = summarize(three(REF));
      expect(s.ok).toBe(true);
      expect(s.problems).toEqual([]);
      expect(s.quality.score).toBe(100);
    });

    it('fails a document returned as its untranslated source while the others are perfect, and names it', () => {
      const s = summarize(three(SRC));
      expect(s.ok).toBe(false);
      expect(problemOf(s, 'b')?.reason).toBe('copied_output');
      expect(s.problems).toHaveLength(1);
      expect(s.quality.score).toBeNull();
    });

    it('treats the source with other spacing or a decomposed letter as still the source', () => {
      const s = summarize(three(`${SRC.replace(/\n/g, '\n\n')}\n`.normalize('NFD')));
      expect(problemOf(s, 'b')?.reason).toBe('copied_output');
    });

    it('fails a document that scores no higher than its own untranslated copy even when the corpus score is far above the corpus copy score', () => {
      const s = summarize(three('Zzzz zzzz zzzz zzzz zzzz zzzz zzzz\nzzzz zzzz zzzz zzzz zzzz zzzz zzzz\nzzzz zzzz zzzz zzzz zzzz zzzz zzzz\nzzzz zzzz zzzz zzzz zzzz zzzz zzzz'));
      expect(problemOf(s, 'b')?.reason).toBe('no_better_than_copy');
      expect(s.quality.score).toBeNull();
    });

    it('fails a half-translated document (the first half of the reference) as incomplete, though it scores far above its copy', () => {
      const half = REF.split('\n').slice(0, 2).join('\n');
      const s = summarize(three(half));
      expect(problemOf(s, 'b')?.reason).toBe('incomplete');
      expect(s.quality.score).toBeNull();
    });

    it('fails a document cut inside its last line (same number of lines, too short) as incomplete', () => {
      const longSource = `${SRC}\nSecond paragraph that carries a long closing sentence about opening hours and fees.`;
      const longRef = `${REF}\nДругий абзац, у якому є довге завершальне речення про години роботи та оплату.`;
      const s = summarize([
        doc('a', longRef, { source: longSource, reference: longRef }),
        doc('b', `${REF}\nДругий абзац`, { source: longSource, reference: longRef }),
      ]);
      expect(problemOf(s, 'b')?.reason).toBe('incomplete');
    });

    it('fails a document in which some lines were left in the source language', () => {
      const mixed = [REF.split('\n')[0], ...SRC.split('\n').slice(1, 3), REF.split('\n')[3]].join('\n');
      const s = summarize(three(mixed));
      expect(problemOf(s, 'b')?.reason).toBe('incomplete');
      expect(problemOf(s, 'b')?.detail).toMatch(/line/);
    });

    it('fails a document whose untranslated lines were changed a little so they no longer equal the source lines (round 2)', () => {
      const ref = REF.split('\n');
      const src = SRC.split('\n');
      const altered = [ref[0], `${src[1]}!`, `${src[2]}.`, ref[3]].join('\n');
      const s = summarize(three(altered));
      expect(problemOf(s, 'b')?.reason).toBe('incomplete');
      expect(problemOf(s, 'b')?.detail).toMatch(/2 line/);
      expect(s.quality.score).toBeNull();
    });

    it('does not call a line left as in the source untranslated when the reference leaves it as it is', () => {
      const src = 'Install\nRun `npm install`.\n```\nnpm install\n```';
      const ref = 'Встановлення\nВиконайте `npm install`.\n```\nnpm install\n```';
      const s = summarize([row({ source: src, reference: ref, hypothesis: ref })]);
      expect(s.ok).toBe(true);
    });

    it('names every golden document that has no row, every row that is not golden, and a document that is there twice', () => {
      const golden = new Map([
        ['a', { source: SRC, reference: REF }],
        ['b', { source: SRC, reference: REF }],
        ['c', { source: SRC, reference: REF }],
      ]);
      const s = summarizeRaw([doc('a', REF), doc('a', REF), doc('zzz', REF)], { ...meta, golden });
      expect(s.ok).toBe(false);
      expect(s.documents).toBe(3);
      const reasons = s.problems.map((p) => `${p.document}:${p.reason}`).sort();
      expect(reasons).toEqual(['a:duplicate', 'b:missing', 'c:missing', 'zzz:unknown_document']);
      expect(s.quality.score).toBeNull();
    });

    it('is not ok with no rows at all, and cannot be built with no golden documents or an empty golden source or reference', () => {
      const golden = new Map([['a', { source: SRC, reference: REF }]]);
      const none = summarizeRaw([], { ...meta, golden });
      expect(none.ok).toBe(false);
      expect(none.problems).toEqual([{ document: 'a', reason: 'missing', kind: 'run', detail: expect.any(String) }]);
      expect(() => summarizeRaw([], { ...meta, golden: new Map() })).toThrow(/golden/);
      expect(() => summarizeRaw([], meta)).toThrow(/golden/);
      for (const bad of [{ source: '', reference: REF }, { source: SRC, reference: '  ' }, { source: undefined, reference: REF }]) {
        expect(() => summarizeRaw([], { ...meta, golden: new Map([['a', bad]]) })).toThrow(/golden/);
      }
    });

    it('takes source and reference from the golden set, never from the row', () => {
      const own = summarizeRaw([doc('a', REF, { source: '', reference: 'junk' })], { ...meta, golden: new Map([['a', { source: SRC, reference: REF }]]) });
      expect(own.ok).toBe(true);
      expect(own.quality.score).toBe(100);
      const withGolden = summarizeRaw([doc('a', SRC, { source: 'x', reference: 'x' })], { ...meta, golden: new Map([['a', { source: SRC, reference: REF }]]) });
      expect(withGolden.problems[0].reason).toBe('copied_output');
    });
  });

  it('reads the stages besides the engine and the cost from the ledger rows, and shows an unpriced call as unknown', () => {
    const withModel = summarize([row({ ledger: { stages: [stage('engine', 0), stage('improve', 300, 1)] } })], meta);
    expect(withModel.improvement_stage).toMatch(/^ran: .*improve/);
    expect(withModel.cost.total_cost_micros).toBe(300);
    expect(withModel.cost.status).toBe('partly unknown');
    const engineOnly = summarize([row({ ledger: { stages: [stage('engine', 0)] } })], meta);
    expect(engineOnly.improvement_stage).toMatch(/^did not run/);
    expect(engineOnly.cost.status).toBe('measured');
    expect(engineOnly.cost.cost_micros_per_document).toBe(0);
  });

  it('does not average a job that left no ledger row (served from the memo, or a wrong database) into the cost per document', () => {
    const paid = row({ ledger: { stages: [stage('engine', 0), stage('improve', 900)] } });
    const silent = row({ name: 'b', ledger: { stages: [] } });
    const some = summarize([paid, silent], meta);
    expect(some.cost.status).toBe('partly unknown');
    expect(some.cost.cost_micros_per_document).toBeNull();
    expect(some.cost.jobs_without_ledger_rows).toBe(1);
    const all = summarize([silent, { ...silent, name: 'c' }], meta);
    expect(all.cost.status).toBe('not measured');
    expect(all.cost.reason).toMatch(/memo/);
  });

  it('adds the possibly paid amount up and carries the low-confidence block count of the job status', () => {
    const s = summarize(
      [row({ lowConfidenceCount: 2, ledger: { stages: [{ ...stage('improve', 10), possiblyPaidAttempts: 1, possiblyPaidMicros: 40 }] } })],
      meta,
    );
    expect(s.cost.possibly_paid_micros).toBe(40);
    expect(s.quality.low_confidence_blocks).toBe(2);
  });

  describe('"did not run" needs an engine row with attempts above zero for every job (D-2)', () => {
    const engine = (attempts) => ({ stages: [stage('engine', 0, 0, attempts)] });

    it('is "not measured" when the ledger read returned no rows at all', () => {
      const s = summarize([row({ ledger: { stages: [] } }), row({ name: 'b', ledger: { stages: [] } })]);
      expect(s.improvement_stage).toMatch(/^not measured/);
      expect(s.improvement_stage).not.toMatch(/did not run/);
    });

    it('is "not measured" when the engine rows have no attempt (every block came from the memo or the rows are not the job\'s)', () => {
      const s = summarize([row({ ledger: engine(0) })]);
      expect(s.improvement_stage).toMatch(/^not measured/);
    });

    it('is "not measured" when only some of the jobs have an engine row', () => {
      const s = summarize([row({ ledger: engine(3) }), row({ name: 'b', ledger: { stages: [] } })]);
      expect(s.improvement_stage).toMatch(/^not measured/);
    });

    it('is "not measured" when one ledger read failed, and "did not run" only when every job shows engine calls', () => {
      const failed = summarize([row({ ledger: engine(3) }), row({ name: 'b', ledger: null, ledgerError: 'psql failed' })]);
      expect(failed.improvement_stage).toMatch(/^not measured/);
      const all = summarize([row({ ledger: engine(3) }), row({ name: 'b', ledger: engine(1) })]);
      expect(all.improvement_stage).toMatch(/^did not run/);
    });

    it('does not accept a saved ledger whose numbers are not numbers: true is not an attempt, a missing cost is not 0 (round 2)', () => {
      const bad = [
        { stages: [{ stage: 'engine', attempts: true, costMicros: 0, unknownCostAttempts: 0, possiblyPaidAttempts: 0, possiblyPaidMicros: 0 }] },
        { stages: [{ stage: 'engine', attempts: 3 }] },
        { stages: [{ stage: 'engine', attempts: 3, costMicros: NaN, unknownCostAttempts: 0, possiblyPaidAttempts: 0, possiblyPaidMicros: 0 }] },
        { stages: 'engine' },
      ];
      for (const ledger of bad) {
        const s = summarize([row({ ledger })]);
        expect(s.improvement_stage).toMatch(/^not measured/);
        expect(s.cost.status).toBe('not measured');
        expect(s.ok).toBe(false);
        expect(s.problems.map((p) => p.reason)).toContain('ledger_invalid');
      }
    });

    it('is "not measured" when the engine rows come from copies of one document and the golden documents have no rows of their own (round 2)', () => {
      const golden = new Map(['a', 'b', 'c'].map((n) => [n, { source: 'xyz', reference: 'abc' }]));
      const s = summarizeRaw([row({ ledger: engine(3) }), row({ ledger: engine(3) }), row({ ledger: engine(3) })], { ...meta, golden });
      expect(s.improvement_stage).toMatch(/^not measured/);
    });

    it('still says "ran" when another stage has calls', () => {
      const s = summarize([row({ ledger: { stages: [stage('engine', 0, 0, 1), stage('improve', 5)] } })]);
      expect(s.improvement_stage).toMatch(/^ran:/);
    });
  });

  it('is not "measured" while a paid call is unsettled, and the cost of a failed job whose id is known is counted (D-6)', () => {
    const open = { ...stage('improve', 0), possiblyPaidAttempts: 1, possiblyPaidMicros: 10000 };
    const s = summarize([row({ ledger: { stages: [stage('engine', 0), open] } })]);
    expect(s.cost.status).toBe('partly unknown');
    expect(s.cost.possibly_paid_attempts).toBe(1);
    const failedJob = summarize([row({}), row({ name: 'b', state: 'timed_out', hypothesis: '', ledger: { stages: [stage('improve', 700)] } })].map((r) => ({ ...r, ledger: r.ledger ?? { stages: [stage('engine', 0)] } })));
    expect(failedJob.cost.total_cost_micros).toBe(700);
    expect(failedJob.cost.note).toMatch(/failed/);
  });
});

describe('the ledger output is decoded strictly (D-7)', () => {
  const line = 'engine|2|10|20|0|0|0|0';
  it('reads a line of eight numbers', () => {
    expect(parseLedgerRows(`${line}\n`)).toEqual([
      { stage: 'engine', attempts: 2, tokensIn: 10, tokensOut: 20, costMicros: 0, unknownCostAttempts: 0, possiblyPaidAttempts: 0, possiblyPaidMicros: 0 },
    ]);
    expect(parseLedgerRows('')).toEqual([]);
  });

  it('rejects a line with a missing, empty or non-numeric field instead of passing NaN on', () => {
    for (const bad of ['engine|2|10|20|0|0|0', 'engine|2|10|20|0|0|0|0|0', 'engine|2|10|x|0|0|0|0', 'engine|2|10||0|0|0|0', 'engine|2|10|20|0|0|0|1e999', '|2|10|20|0|0|0|0', 'engine|-1|10|20|0|0|0|0']) {
      expect(() => parseLedgerRows(bad)).toThrow(/ledger/);
    }
  });
});

describe('the ledger query', () => {
  it('takes only a uuid, so no job id can carry SQL', () => {
    expect(() => ledgerSql("00000000-0000-0000-0000-000000000001'; DROP TABLE ledger_events; --")).toThrow(/uuid/);
    expect(() => ledgerSql('not-a-uuid')).toThrow(/uuid/);
    expect(ledgerSql('00000000-0000-0000-0000-000000000001')).toContain("'00000000-0000-0000-0000-000000000001'::uuid");
  });

  // The command repeats the SQL of readJobLedger because it has no Prisma client. Every aggregate and the whole FROM
  // to GROUP BY block must be the same text in both, so the cost the command prints is the cost the ledger reads.
  const squash = (sql) =>
    sql
      .replace(/::text/g, '')
      .replace(/\s+AS\s+"[A-Za-z]+"/g, '')
      .replace(/\$\{jobId\}::uuid/g, 'JOB')
      .replace(/'00000000-0000-0000-0000-000000000001'::uuid/g, 'JOB')
      .replace(/\s+/g, '')
      .toLowerCase();

  it('is the query of packages/ledger/src/reader.ts', async () => {
    const reader = squash(await readFile(join(root, 'packages/ledger/src/reader.ts'), 'utf8'));
    const ours = squash(ledgerSql('00000000-0000-0000-0000-000000000001'));
    const block = (text) => text.slice(text.indexOf('fromledger_eventsasr'), text.indexOf('orderbyr.stage'));
    expect(block(ours).length).toBeGreaterThan(200);
    expect(block(reader)).toBe(block(ours));
    for (const expression of [
      'count(*)',
      'coalesce(sum(s.tokens_in),0)',
      'coalesce(sum(s.tokens_out),0)',
      'coalesce(sum(s.cost_micros),0)',
      "count(*)filter(wheres.event='settled'ands.cost_microsisnull)",
      'count(*)filter(wheres.idisnull)',
      'coalesce(sum(r.estimated_cost_micros)filter(wheres.idisnull),0)',
    ]) {
      expect(ours).toContain(expression);
      expect(reader).toContain(expression);
    }
  });
});

// A fake stack: registers, accepts an upload, answers the status and the output. `mode` decides what the output is.
async function fakeStack({ mode, brokenDocument, statusDelayMs = 0, hangStatus = false, hangCreate = false }) {
  const golden = join(root, 'tools/eval/golden');
  const names = new Map();
  const calls = [];
  const server = createServer((req, res) => {
    calls.push(`${req.method} ${req.url.split('?')[0]}`);
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const json = (status, body, headers = {}) => res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
      if (req.url === '/auth/register') return json(201, { accountId: 'a' });
      if (req.url === '/auth/session') return json(200, { accountId: 'a' }, { 'set-cookie': 'sid=1; Path=/' });
      if (req.method === 'POST' && req.url.startsWith('/jobs')) {
        const name = /filename="([^"]+)"/.exec(Buffer.concat(chunks).toString('utf8'))[1];
        const id = `00000000-0000-0000-0000-${String(names.size + 1).padStart(12, '0')}`;
        names.set(id, name);
        // The job exists, but the answer never comes: the client cannot know its id.
        if (hangCreate) return;
        return json(202, { id });
      }
      const id = /\/jobs\/([0-9a-f-]{36})/.exec(req.url)?.[1];
      const name = names.get(id);
      if (req.url.endsWith('/output')) {
        const reference = await readFile(join(golden, 'uk', name), 'utf8');
        const source = await readFile(join(golden, 'en', name), 'utf8');
        // 'mixed': the first document is the untranslated source, the others are perfect.
        // 'half': the first half of the lines of every reference.
        const text =
          mode === 'reference' || (mode === 'mixed' && !name.startsWith('01'))
            ? reference
            : mode === 'copy' || mode === 'mixed'
              ? source
              : mode === 'half'
                ? reference.split('\n').slice(0, Math.ceil(reference.split('\n').length / 2)).join('\n')
                : mode === 'empty'
                  ? ''
                  : 'some text';
        return res.writeHead(200).end(text);
      }
      if (name === brokenDocument) return res.writeHead(500).end('boom');
      if (hangStatus) return;
      if (statusDelayMs > 0) await new Promise((r) => setTimeout(r, statusDelayMs));
      return json(200, { state: 'succeeded', low_confidence_count: 0 });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, calls, close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

describe('measure.mjs against a fake stack', () => {
  it('goes through the public API, saves raw rows, and recomputes the same numbers from them with no stack', async () => {
    const stack = await fakeStack({ mode: 'reference' });
    const out = join(await mkdtemp(join(tmpdir(), 'measure-')), 'run');
    try {
      const first = await exec(['--target', 'api', '--api-url', stack.url, '--poll-ms', '1', '--out', out]);
      expect(first.code).toBe(0);
      expect(first.stdout).toMatch(/documents:\s+7 \(succeeded 7, failed 0\)/);
      expect(first.stdout).toMatch(/quality \(chrF\):\s+100 on n=7/);
      expect(first.stdout).toMatch(/cost per document:\s+not measured/);
      expect(stack.calls.filter((c) => c === 'POST /jobs')).toHaveLength(7);
      const saved = JSON.parse(await readFile(join(out, 'rows.json'), 'utf8'));
      expect(saved.rows).toHaveLength(7);
      expect(saved.rows.every((r) => typeof r.source === 'string' && r.source.length > 0)).toBe(true);
    } finally {
      stack.close();
    }
    const again = await exec(['--from', out]);
    const summary = JSON.parse(await readFile(join(out, 'summary.json'), 'utf8'));
    expect(again.stdout).toContain(`quality (chrF):      ${summary.quality.score} on n=7`);
    expect(again.stdout).toContain(`copy baseline:       ${summary.quality.copy_baseline}`);
  });

  it('is not green on output that is not a translation: junk, the untranslated input, an empty file', async () => {
    for (const [mode, code, failedWith] of [
      ['junk', 4, 'incomplete'],
      ['copy', 4, 'copied_output'],
      ['empty', 1, 'empty_output 7'],
    ]) {
      const stack = await fakeStack({ mode });
      try {
        const result = await exec(['--target', 'api', '--api-url', stack.url, '--poll-ms', '1']);
        expect({ mode, code: result.code }).toEqual({ mode, code });
        expect(result.stdout).toMatch(/quality \(chrF\):\s+not measured/);
        expect(result.stdout + result.stderr).toContain(failedWith);
        expect(result.stderr).toContain('01-maintenance-notice.md');
      } finally {
        stack.close();
      }
    }
  });

  it('is not green when one document is returned untranslated and six are perfect, and names the document (D-1)', async () => {
    const stack = await fakeStack({ mode: 'mixed' });
    try {
      const result = await exec(['--target', 'api', '--api-url', stack.url, '--poll-ms', '1']);
      expect(result.code).toBe(4);
      expect(result.stdout).toMatch(/quality \(chrF\):\s+not measured/);
      expect(result.stderr).toMatch(/01-maintenance-notice\.md: copied_output/);
      expect(result.stderr).not.toMatch(/02-install-guide\.md/);
    } finally {
      stack.close();
    }
  });

  it('is not green when every document is only its first half, which still scores far above the copy (D-1)', async () => {
    const stack = await fakeStack({ mode: 'half' });
    try {
      const result = await exec(['--target', 'api', '--api-url', stack.url, '--poll-ms', '1']);
      expect(result.code).toBe(4);
      expect(result.stderr).toMatch(/07-api-note\.md: incomplete/);
      expect(result.stdout).toMatch(/quality \(chrF\):\s+not measured/);
    } finally {
      stack.close();
    }
  });

  it('exits non-zero with no quality number when the rows are empty, or a row has no source and is not a golden document (D-3)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'measure-'));
    const write = async (name, rows) => {
      const d = join(dir, name);
      await mkdir(d, { recursive: true });
      await writeFile(join(d, 'rows.json'), JSON.stringify({ rows, meta: { path: 'test', latencyDefinition: 'test' } }));
      return d;
    };
    const empty = await exec(['--from', await write('empty', [])]);
    expect(empty.code).not.toBe(0);
    expect(empty.stdout).toMatch(/quality \(chrF\):\s+not measured/);
    expect(empty.stderr).toMatch(/01-maintenance-notice\.md: missing/);
    const saved = JSON.parse(await readFile(join(root, 'docs/evidence/quality/engine-alone-20261212/rows.json'), 'utf8')).rows;
    const stranger = await exec(['--from', await write('stranger', [...saved, { name: 'zz.md', state: 'succeeded', latencyMs: 1, hypothesis: 'text', reference: 'text' }])]);
    expect(stranger.code).not.toBe(0);
    expect(stranger.stderr).toMatch(/zz\.md: unknown_document/);
    const blank = await exec(['--from', await write('blank', saved.map((r, i) => (i === 0 ? { ...r, source: '' } : r)))]);
    expect(blank.code).toBe(0);
  });

  it('--expect engine and --expect improved exit 3 when the ledger read returned nothing for the jobs (D-2)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'measure-'));
    const saved = JSON.parse(await readFile(join(root, 'docs/evidence/quality/engine-alone-20261212/rows.json'), 'utf8'));
    const d = join(dir, 'empty-read');
    await mkdir(d, { recursive: true });
    await writeFile(join(d, 'rows.json'), JSON.stringify({ ...saved, rows: saved.rows.map((r) => ({ ...r, ledger: { stages: [] } })) }));
    for (const expect_ of ['engine', 'improved']) {
      const result = await exec(['--from', d, '--expect', expect_]);
      expect({ expect_, code: result.code }).toEqual({ expect_, code: 3 });
      expect(result.stdout).not.toMatch(/did not run/);
    }
    const engineRows = { ...saved, rows: saved.rows.map((r) => ({ ...r, ledger: { stages: [{ stage: 'engine', attempts: 4, tokensIn: 0, tokensOut: 0, costMicros: 0, unknownCostAttempts: 0, possiblyPaidAttempts: 0, possiblyPaidMicros: 0 }] } })) };
    const e = join(dir, 'engine-read');
    await mkdir(e, { recursive: true });
    await writeFile(join(e, 'rows.json'), JSON.stringify(engineRows));
    expect((await exec(['--from', e, '--expect', 'engine'])).code).toBe(0);
    expect((await exec(['--from', e, '--expect', 'improved'])).code).toBe(3);
  });

  it('records a ledger read error on the row, keeps every row measured, saves them, and fails the run naming the documents (D-4)', async () => {
    const stack = await fakeStack({ mode: 'reference' });
    const out = join(await mkdtemp(join(tmpdir(), 'measure-')), 'run');
    try {
      const result = await exec(['--target', 'api', '--api-url', stack.url, '--poll-ms', '1', '--ledger-url', 'postgres://127.0.0.1:1/none', '--out', out]);
      expect(result.code).toBe(1);
      expect(result.stderr).toMatch(/04-release-notes\.md: ledger/);
      const saved = JSON.parse(await readFile(join(out, 'rows.json'), 'utf8'));
      expect(saved.rows).toHaveLength(7);
      expect(saved.rows.every((r) => r.ledger === null && typeof r.ledgerError === 'string' && r.ledgerError.length > 0)).toBe(true);
      expect(result.stdout).toMatch(/improvement stage:\s+not measured/);
    } finally {
      stack.close();
    }
  });

  it('keeps the id of a job that was created when a later request fails, so its ledger rows are still read (D-6)', async () => {
    const stack = await fakeStack({ mode: 'reference', brokenDocument: '04-release-notes.md' });
    const out = join(await mkdtemp(join(tmpdir(), 'measure-')), 'run');
    try {
      await exec(['--target', 'api', '--api-url', stack.url, '--poll-ms', '1', '--ledger-url', 'postgres://127.0.0.1:1/none', '--out', out]);
      const saved = JSON.parse(await readFile(join(out, 'rows.json'), 'utf8'));
      const broken = saved.rows.find((r) => r.name === '04-release-notes.md');
      expect(broken.jobId).toMatch(/^00000000-0000-0000-0000-/);
      expect(typeof broken.ledgerError).toBe('string');
    } finally {
      stack.close();
    }
  });

  it('does not count a poll that answers succeeded after the deadline as a success, and does not wait on a request that never answers (D-7)', async () => {
    const late = await fakeStack({ mode: 'reference', statusDelayMs: 600 });
    try {
      const result = await exec(['--target', 'api', '--api-url', late.url, '--poll-ms', '1', '--timeout-s', '0.3']);
      expect(result.code).toBe(1);
      expect(result.stdout).toMatch(/succeeded 0, failed 7: timed_out 7/);
    } finally {
      late.close();
    }
    const hung = await fakeStack({ mode: 'reference', hangStatus: true });
    try {
      const started = Date.now();
      const result = await exec(['--target', 'api', '--api-url', hung.url, '--poll-ms', '1', '--timeout-s', '0.3']);
      expect(result.code).toBe(1);
      expect(result.stdout).toMatch(/succeeded 0, failed 7: timed_out 7/);
      expect(Date.now() - started).toBeLessThan(20000);
    } finally {
      hung.close();
    }
  });

  it('names the documents and the ledger errors even when --expect fails first (round 2)', async () => {
    const stack = await fakeStack({ mode: 'reference' });
    try {
      const result = await exec(['--target', 'api', '--api-url', stack.url, '--poll-ms', '1', '--ledger-url', 'postgres://127.0.0.1:1/none', '--expect', 'engine']);
      expect(result.code).toBe(3);
      expect(result.stderr).toMatch(/04-release-notes\.md: ledger_read_failed/);
    } finally {
      stack.close();
    }
  });

  it('does not make up an empty ledger for a job whose creation was never answered: its cost is not measured (round 2)', async () => {
    const stack = await fakeStack({ mode: 'reference', hangCreate: true });
    const out = join(await mkdtemp(join(tmpdir(), 'measure-')), 'run');
    try {
      const result = await exec(['--target', 'api', '--api-url', stack.url, '--poll-ms', '1', '--timeout-s', '0.3', '--ledger-url', 'postgres://127.0.0.1:1/none', '--out', out]);
      expect(result.code).toBe(1);
      const saved = JSON.parse(await readFile(join(out, 'rows.json'), 'utf8'));
      expect(saved.rows.every((r) => r.ledger === null && /creation .* unknown/.test(r.ledgerError))).toBe(true);
      expect(result.stdout).toMatch(/cost per document:\s+not measured/);
    } finally {
      stack.close();
    }
  });

  it('does not sleep past the deadline between polls (round 2)', async () => {
    const stack = await fakeStack({ mode: 'reference', statusDelayMs: 0 });
    try {
      const started = Date.now();
      const result = await exec(['--target', 'api', '--api-url', stack.url, '--poll-ms', '60000', '--timeout-s', '0.3']);
      expect(result.code).toBe(1);
      expect(result.stdout).toMatch(/timed_out 7/);
      expect(Date.now() - started).toBeLessThan(15000);
    } finally {
      stack.close();
    }
  });

  describe('--target engine against a fake engine', () => {
    // `answer(text)` returns what the fake engine puts in its 200 body, or null to never answer.
    async function fakeEngine(answer) {
      const server = createServer((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const body = answer(JSON.parse(Buffer.concat(chunks).toString('utf8')).q);
          if (body === null) return;
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
        });
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      return {
        url: `http://127.0.0.1:${server.address().port}`,
        close: () => {
          server.closeAllConnections();
          server.close();
        },
      };
    }

    it('fails every document when the engine answers 200 without translatedText, instead of writing "undefined" into the text (D-5)', async () => {
      for (const body of [{}, { translatedText: '' }, { translatedText: '   ' }, { translatedText: 7 }, { translatedText: null }]) {
        const engine = await fakeEngine(() => body);
        const out = join(await mkdtemp(join(tmpdir(), 'measure-')), 'run');
        try {
          const result = await exec(['--target', 'engine', '--engine-url', engine.url, '--out', out]);
          expect({ body, code: result.code }).toEqual({ body, code: 1 });
          expect(result.stdout).toMatch(/succeeded 0, failed 7/);
          const saved = JSON.parse(await readFile(join(out, 'rows.json'), 'utf8'));
          expect(saved.rows.every((r) => !r.hypothesis.includes('undefined'))).toBe(true);
        } finally {
          engine.close();
        }
      }
    });

    it('honours --timeout-s for a request that never answers (D-7)', async () => {
      const engine = await fakeEngine(() => null);
      try {
        const started = Date.now();
        const result = await exec(['--target', 'engine', '--engine-url', engine.url, '--timeout-s', '0.3']);
        expect(result.code).toBe(1);
        expect(result.stdout).toMatch(/succeeded 0, failed 7: timed_out 7/);
        expect(Date.now() - started).toBeLessThan(20000);
      } finally {
        engine.close();
      }
    });
  });

  it('keeps the documents it measured when one document errors out, and fails the run', async () => {
    const stack = await fakeStack({ mode: 'reference', brokenDocument: '04-release-notes.md' });
    const out = join(await mkdtemp(join(tmpdir(), 'measure-')), 'run');
    try {
      const result = await exec(['--target', 'api', '--api-url', stack.url, '--poll-ms', '1', '--out', out]);
      expect(result.code).toBe(1);
      expect(result.stdout).toMatch(/succeeded 6, failed 1: error: status answered 500 1/);
      const saved = JSON.parse(await readFile(join(out, 'rows.json'), 'utf8'));
      expect(saved.rows).toHaveLength(7);
    } finally {
      stack.close();
    }
  });

  it('fails --expect when no ledger was read, instead of passing an unchecked expectation', async () => {
    const stack = await fakeStack({ mode: 'reference' });
    try {
      for (const expect_ of ['engine', 'improved']) {
        const result = await exec(['--target', 'api', '--api-url', stack.url, '--poll-ms', '1', '--expect', expect_]);
        expect(result.code).toBe(3);
        expect(result.stderr).toMatch(/read no ledger/);
      }
      expect((await exec(['--target', 'api', '--api-url', stack.url, '--expect', 'maybe'])).code).toBe(2);
    } finally {
      stack.close();
    }
  });

  it('gives rows saved before the baseline existed their source text from the golden set, and recomputes the saved numbers', async () => {
    const dir = join(root, 'docs/evidence/quality');
    for (const name of await readdir(dir)) {
      const saved = JSON.parse(await readFile(join(dir, name, 'summary.json'), 'utf8'));
      const result = await exec(['--from', join(dir, name)]);
      expect(result.code).toBe(0);
      expect(result.stdout).toContain(`quality (chrF):      ${saved.quality.score} on n=${saved.quality.sample_size}`);
      expect(result.stdout).toContain(`latency p50 / p95:   ${saved.latency_ms.p50} / ${saved.latency_ms.p95} ms`);
      expect(result.stdout).toMatch(/copy baseline:\s+8\.1 /);
    }
  });
});
