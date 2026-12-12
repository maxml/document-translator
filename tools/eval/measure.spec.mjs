import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chrf, percentile } from './chrf.mjs';
import { ledgerSql } from './ledger-sql.mjs';
import { summarize } from './summary.mjs';

const run = promisify(execFile);
const root = process.cwd();
const measure = join(root, 'tools/eval/measure.mjs');
const meta = { path: 'test', latencyDefinition: 'test' };

// Runs the command and returns its exit code with the output, whether it passed or not.
async function exec(args) {
  try {
    const out = await run('node', [measure, ...args]);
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
    const s = summarize([row({}), row({ state: 'failed', latencyMs: 99999, hypothesis: '' })], meta);
    expect(s.succeeded).toBe(1);
    expect(s.failed).toBe(1);
    expect(s.latency_ms.sample_size).toBe(1);
    expect(s.latency_ms.p95).toBe(10);
  });

  it('counts a job that succeeded with an empty output as a failure, not as a fast zero-quality success', () => {
    const s = summarize([row({}), row({ latencyMs: 1, hypothesis: '  \n' })], meta);
    expect(s.succeeded).toBe(1);
    expect(s.failures).toEqual({ empty_output: 1 });
    expect(s.latency_ms.p50).toBe(10);
  });

  it('reports the score of the untranslated input beside the score, and says when the output is no better than it', () => {
    const copied = summarize([row({ source: 'Hello world', hypothesis: 'Hello world', reference: 'Привіт світе' })], meta);
    expect(copied.quality.above_copy_baseline).toBe(false);
    const translated = summarize([row({ source: 'Hello world', hypothesis: 'Привіт, світе', reference: 'Привіт світе' })], meta);
    expect(translated.quality.copy_baseline).toBeLessThan(translated.quality.score);
    expect(translated.quality.above_copy_baseline).toBe(true);
    const old = summarize([row({ source: undefined })], meta);
    expect(old.quality.copy_baseline).toBeNull();
    expect(old.quality.above_copy_baseline).toBeNull();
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
async function fakeStack({ mode, brokenDocument }) {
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
        return json(202, { id });
      }
      const id = /\/jobs\/([0-9a-f-]{36})/.exec(req.url)?.[1];
      const name = names.get(id);
      if (req.url.endsWith('/output')) {
        const text =
          mode === 'reference' ? await readFile(join(golden, 'uk', name), 'utf8') : mode === 'copy' ? await readFile(join(golden, 'en', name), 'utf8') : mode === 'empty' ? '' : 'some text';
        return res.writeHead(200).end(text);
      }
      if (name === brokenDocument) return res.writeHead(500).end('boom');
      return json(200, { state: 'succeeded', low_confidence_count: 0 });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, calls, close: () => server.close() };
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
      ['junk', 4, null],
      ['copy', 4, null],
      ['empty', 1, 'empty_output 7'],
    ]) {
      const stack = await fakeStack({ mode });
      try {
        const result = await exec(['--target', 'api', '--api-url', stack.url, '--poll-ms', '1']);
        expect({ mode, code: result.code }).toEqual({ mode, code });
        if (failedWith) expect(result.stdout).toContain(failedWith);
        else expect(result.stdout).toContain('NO HIGHER THAN COPYING THE INPUT');
      } finally {
        stack.close();
      }
    }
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
