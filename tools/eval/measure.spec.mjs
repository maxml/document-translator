import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chrf, percentile } from './chrf.mjs';
import { summarize } from './summary.mjs';

const run = promisify(execFile);
const measure = join(process.cwd(), 'tools/eval/measure.mjs');
const meta = { path: 'test', latencyDefinition: 'test' };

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
  const row = (over) => ({ name: 'a', state: 'succeeded', latencyMs: 10, hypothesis: 'abc', reference: 'abc', jobId: null, ledger: null, ...over });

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

  it('reads the improvement stage and the cost from the ledger rows, and shows an unpriced call as unknown', () => {
    const stage = (name, costMicros, unknown) => ({ stage: name, attempts: 2, costMicros, unknownCostAttempts: unknown, possiblyPaidAttempts: 0, possiblyPaidMicros: 0 });
    const withModel = summarize([row({ ledger: { stages: [stage('engine', 0, 0), stage('improve', 300, 1)] } })], meta);
    expect(withModel.improvement_stage).toMatch(/^ran/);
    expect(withModel.cost.total_cost_micros).toBe(300);
    expect(withModel.cost.status).toBe('partly unknown');
    const engineOnly = summarize([row({ ledger: { stages: [stage('engine', 0, 0)] } })], meta);
    expect(engineOnly.improvement_stage).toMatch(/^did not run/);
    expect(engineOnly.cost.status).toBe('measured');
  });
});

describe('measure.mjs against a fake stack', () => {
  it('goes through the public API, saves raw rows, and recomputes the same numbers from them with no stack', async () => {
    const calls = [];
    const server = createServer((req, res) => {
      calls.push(`${req.method} ${req.url.split('?')[0]}`);
      req.resume();
      req.on('end', () => {
        if (req.url === '/auth/register') return res.writeHead(201, { 'content-type': 'application/json' }).end('{"accountId":"a"}');
        if (req.url === '/auth/session') return res.writeHead(200, { 'set-cookie': 'sid=1; Path=/', 'content-type': 'application/json' }).end('{"accountId":"a"}');
        if (req.method === 'POST' && req.url.startsWith('/jobs')) return res.writeHead(202, { 'content-type': 'application/json' }).end('{"id":"00000000-0000-0000-0000-000000000001"}');
        if (req.url.endsWith('/output')) return res.writeHead(200).end('some text');
        return res.writeHead(200, { 'content-type': 'application/json' }).end('{"state":"succeeded"}');
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}`;
    const out = join(await mkdtemp(join(tmpdir(), 'measure-')), 'run');
    try {
      const first = await run('node', [measure, '--target', 'api', '--api-url', url, '--poll-ms', '1', '--out', out]);
      expect(first.stdout).toMatch(/documents:\s+7 \(succeeded 7, failed 0\)/);
      expect(first.stdout).toMatch(/cost per document:\s+not measured/);
      expect(calls.filter((c) => c === 'POST /jobs')).toHaveLength(7);
      const saved = JSON.parse(await readFile(join(out, 'rows.json'), 'utf8'));
      expect(saved.rows).toHaveLength(7);
    } finally {
      server.close();
    }
    const again = await run('node', [measure, '--from', out]);
    const summary = JSON.parse(await readFile(join(out, 'summary.json'), 'utf8'));
    expect(again.stdout).toContain(`quality (chrF):      ${summary.quality.score} on n=7`);
  });
});
