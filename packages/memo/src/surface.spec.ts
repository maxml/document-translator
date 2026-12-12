import * as fs from 'fs';
import * as path from 'path';

const root = path.resolve(__dirname, '../../..');

function listFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

function productionFiles(): string[] {
  const dirs = ['src', 'bin'].map((d) => path.join(root, 'packages/memo', d));
  return dirs
    .flatMap((d) => listFiles(d))
    .filter((f) => {
      const name = path.basename(f);
      if (name.includes('.spec.') || name.includes('.test.')) return false;
      return /\.(ts|mts|js|mjs)$/.test(name);
    });
}

function rel(file: string): string {
  return path.relative(root, file).split(path.sep).join('/');
}

function sources(): Array<[string, string]> {
  return productionFiles().map((f) => [rel(f), fs.readFileSync(f, 'utf8')]);
}

describe('memo package surface', () => {
  it('the index exports exactly the four runtime names', () => {
    const mod = require('./index');
    expect(Object.keys(mod).sort()).toEqual(
      ['MEMO_KEY_SCHEMA_VERSION', 'MemoError', 'createMemo', 'memoKey'].sort(),
    );
    expect(Number.isInteger(mod.MEMO_KEY_SCHEMA_VERSION)).toBe(true);
    expect(mod.MEMO_KEY_SCHEMA_VERSION).toBeGreaterThan(0);
    expect(typeof mod.MemoError).toBe('function');
    expect(mod.MemoError.prototype instanceof Error).toBe(true);
  });

  it('the memo object has exactly lookupOrClaim, store, release, peek and evict', () => {
    const { createMemo } = require('./index');
    const memo = createMemo({ db: {}, leaseMs: 3000, pollIntervalMs: 100 });
    expect(Object.keys(memo).sort()).toEqual(['evict', 'lookupOrClaim', 'peek', 'release', 'store']);
    for (const value of Object.values(memo)) expect(typeof value).toBe('function');
  });

  it('the lease and the polling interval are required and have no default', () => {
    const { createMemo } = require('./index');
    const bad: unknown[] = [0, -5, 1.5, '3000', NaN, Infinity];
    const cases: Array<Record<string, unknown>> = [
      { db: {} },
      { db: {}, pollIntervalMs: 100 },
      { db: {}, leaseMs: 3000 },
    ];
    for (const v of bad) {
      cases.push({ db: {}, leaseMs: v, pollIntervalMs: 100 });
      cases.push({ db: {}, leaseMs: 3000, pollIntervalMs: v });
    }
    for (const args of cases) expect(() => createMemo(args)).toThrow();
    expect(() => createMemo({ db: {}, leaseMs: 1, pollIntervalMs: 1 })).not.toThrow();
    expect(() => createMemo({ db: {}, leaseMs: 1, pollIntervalMs: 5000 })).not.toThrow();
  });

  it('the package has production files and none calls the engine', () => {
    const files = sources();
    expect(files.length).toBeGreaterThan(0);
    expect(files.map(([name]) => name)).toContain('packages/memo/src/index.ts');
    const engine = /@document-translator\/engine|engine\/src|\/engine['"\/]/;
    const net = /['"](node:)?(http|https|undici|axios|node-fetch)['"]/;
    for (const [name, text] of files) {
      expect({ name, hit: engine.test(text) }).toEqual({ name, hit: false });
      expect({ name, hit: net.test(text) }).toEqual({ name, hit: false });
      expect({ name, hit: text.includes('fetch(') }).toEqual({ name, hit: false });
    }
  });

  it('no production file gives the lease or the polling interval a default or compares it with another duration', () => {
    const dflt = /(leaseMs|pollIntervalMs)\s*(\?\?|\|\||=)\s*[0-9]/;
    const other = /MEMO_CLAIM_LEASE|ENGINE_TIMEOUT|ENGINE_RETRIES|engineCall|QUEUE_EXPIRY|loadDeadlines/;
    const files = sources();
    expect(files.map(([name]) => name)).toContain('packages/memo/src/index.ts');
    for (const [name, text] of files) {
      expect({ name, hit: dflt.test(text) }).toEqual({ name, hit: false });
      expect({ name, hit: other.test(text) }).toEqual({ name, hit: false });
    }
  });

  it('the shipped deadlines keep the lease above the engine call', () => {
    const { loadDeadlines } = require('../../config/src');
    const { createMemo } = require('./index');
    const d = loadDeadlines({});
    expect(d.engineCallNs).toBeLessThan(d.base.MEMO_CLAIM_LEASE_S * 1e9);
    const leaseMs = d.base.MEMO_CLAIM_LEASE_S * 1000;
    expect(() => createMemo({ db: {}, leaseMs, pollIntervalMs: 250 })).not.toThrow();
  });

  it('the migration and the schema file exist and the claim has a lease column', () => {
    const dir = path.join(root, 'packages/db/prisma/migrations');
    const found = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name.endsWith('_memo'));
    expect(found.length).toBe(1);
    const sql = fs.readFileSync(path.join(dir, found[0].name, 'migration.sql'), 'utf8');
    expect(sql).toContain('translation_memo');
    expect(sql).toContain('translation_memo_claim');
    expect(sql).toMatch(/lease_expires_at[^,\n]*NOT NULL/i);
    expect(sql).toMatch(/claim_id/);
    expect(sql).toMatch(/hit_count/);
    expect(fs.existsSync(path.join(root, 'packages/db/prisma/schema/memo.prisma'))).toBe(true);
  });
});
