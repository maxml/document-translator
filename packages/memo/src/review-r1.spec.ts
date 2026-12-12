// Review round 1: properties the frozen tests leave open (unit level, no database).
import * as fs from 'fs';
import * as path from 'path';
import { makeRequest } from '../test/memo-helpers';

const root = path.resolve(__dirname, '../../..');
const memoRoot = path.join(root, 'packages/memo');

function code(err: unknown): unknown {
  return typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined;
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error('promise resolved, a rejection was expected');
}

// A database double that records every statement and answers like PostgreSQL would for store.
function fakeTx(): { tx: any; writes: string[]; reads: string[] } {
  const writes: string[] = [];
  const reads: string[] = [];
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray): Promise<unknown> => {
      const sql = strings.join('?');
      reads.push(sql);
      if (sql.includes('transaction_isolation')) return [{ level: 'read committed' }];
      if (sql.includes('DELETE FROM translation_memo_claim')) {
        writes.push(sql);
        return [{ lead_ws: '', trail_ws: '' }];
      }
      return [];
    },
    $executeRaw: async (strings: TemplateStringsArray): Promise<number> => {
      writes.push(strings.join('?'));
      return 1;
    },
  };
  return { tx, writes, reads };
}

// Loads the memo with the ledger's public reserve replaced, as a later ledger change could leave it.
function memoWithReserve(reserve: (...args: unknown[]) => Promise<unknown>): { createMemo: any; makeFencedTx: any } {
  let loaded: { createMemo: any; makeFencedTx: any } | undefined;
  jest.isolateModules(() => {
    jest.doMock('@document-translator/ledger', () => ({
      ...jest.requireActual('@document-translator/ledger'),
      reserve,
    }));
    const { createMemo } = require('./index');
    const { makeFencedTx } = require('../../queue/testing');
    loaded = { createMemo, makeFencedTx };
  });
  jest.dontMock('@document-translator/ledger');
  return loaded!;
}

describe('review r1: the fence check of store fails closed', () => {
  const claim = { id: 'claim-1', key: 'a'.repeat(64) };

  it('a plain transaction is refused even when the ledger rejects the probe with another code first', async () => {
    const { createMemo, makeFencedTx } = memoWithReserve(async () => {
      throw Object.assign(new Error('unknown stage'), { name: 'LedgerError', code: 'unknown_stage' });
    });
    const plain = fakeTx();
    const memo = createMemo({ db: plain.tx, leaseMs: 1000, pollIntervalMs: 10 });
    const err = await rejection(memo.store(plain.tx, claim, 'uk: x'));
    expect(code(err)).toBe('not_fenced');
    expect(plain.writes).toEqual([]);

    // Control: the same ledger with a fenced transaction stores, so the refusal above is about the fence.
    const fenced = fakeTx();
    const ok = await memo.store(makeFencedTx(fenced.tx), claim, 'uk: x');
    expect(ok).toEqual({ text: 'uk: x' });
    expect(fenced.writes.length).toBeGreaterThan(0);
  });

  it('a plain transaction is refused even when the ledger probe resolves', async () => {
    const { createMemo } = memoWithReserve(async () => ({ attempt: 1 }));
    const plain = fakeTx();
    const memo = createMemo({ db: plain.tx, leaseMs: 1000, pollIntervalMs: 10 });
    const err = await rejection(memo.store(plain.tx, claim, 'uk: x'));
    expect(code(err)).toBe('not_fenced');
    expect(plain.writes).toEqual([]);
  });
});

describe('review r1: distinct requests never share a key', () => {
  it('two texts that differ only in an unpaired surrogate get different keys or are refused', () => {
    const { memoKey } = require('./index');
    const a = makeRequest({ text: 'alpha ' + String.fromCodePoint(0xd800) });
    const b = makeRequest({ text: 'alpha ' + String.fromCodePoint(0xdc00) });
    expect(a.text).not.toBe(b.text);
    let ka: unknown;
    let kb: unknown;
    try {
      ka = memoKey(a);
      kb = memoKey(b);
    } catch (err) {
      expect(code(err)).toBe('invalid_request');
      return;
    }
    expect(ka).not.toBe(kb);
  });

  it('two glossary fields that differ only in an unpaired surrogate get different keys or are refused', () => {
    const { memoKey } = require('./index');
    const base = makeRequest();
    const a = { ...base, glossary: 'g' + String.fromCodePoint(0xd801) };
    const b = { ...base, glossary: 'g' + String.fromCodePoint(0xdfff) };
    let ka: unknown;
    let kb: unknown;
    try {
      ka = memoKey(a);
      kb = memoKey(b);
    } catch (err) {
      expect(code(err)).toBe('invalid_request');
      return;
    }
    expect(ka).not.toBe(kb);
  });

  it('lookupOrClaim refuses an unpaired surrogate before any database access', async () => {
    const { createMemo } = require('./index');
    const touched: string[] = [];
    const db = {
      $queryRaw: async (s: TemplateStringsArray) => { touched.push(s.join('?')); throw new Error('database touched'); },
      $executeRaw: async (s: TemplateStringsArray) => { touched.push(s.join('?')); throw new Error('database touched'); },
    };
    const memo = createMemo({ db, leaseMs: 1000, pollIntervalMs: 10 });
    const err = await rejection(
      memo.lookupOrClaim(makeRequest({ text: 'alpha ' + String.fromCodePoint(0xd800) }), { itemId: 'i', retryCount: 0 }),
    );
    expect(code(err)).toBe('invalid_request');
    expect(touched).toEqual([]);
  });
});

describe('review r1: invalid_request is the answer for every value the tables cannot hold', () => {
  function untouchedDb(): { db: any; touched: string[] } {
    const touched: string[] = [];
    const fail = async (s: TemplateStringsArray): Promise<never> => {
      touched.push(s.join('?'));
      throw new Error('database touched');
    };
    return { db: { $queryRaw: fail, $executeRaw: fail }, touched };
  }

  it('a malformed request or holder is refused with invalid_request before any database access', async () => {
    const { createMemo, MemoError } = require('./index');
    const { db, touched } = untouchedDb();
    const memo = createMemo({ db, leaseMs: 1000, pollIntervalMs: 10 });
    const good = makeRequest();
    const cases: Array<[unknown, unknown]> = [
      [{ ...good, glossary: undefined }, { itemId: 'i', retryCount: 0 }],
      [{ ...good, text: 5 }, { itemId: 'i', retryCount: 0 }],
      [null, { itemId: 'i', retryCount: 0 }],
      [good, null],
      [good, { itemId: '', retryCount: 0 }],
      [good, { itemId: 'i', retryCount: -1 }],
      [good, { itemId: 'i', retryCount: 1.5 }],
      // The claim table holds retry_count as integer and text without NUL.
      [good, { itemId: 'i', retryCount: 2 ** 31 }],
      [good, { itemId: 'i' + String.fromCodePoint(0), retryCount: 0 }],
    ];
    for (const [request, holder] of cases) {
      const err = await rejection(memo.lookupOrClaim(request, holder));
      expect({ holder, err: err instanceof MemoError, code: code(err) }).toEqual({ holder, err: true, code: 'invalid_request' });
    }
    expect(touched).toEqual([]);
  });

  it('store refuses a malformed claim or text with invalid_request and writes nothing', async () => {
    const { createMemo } = require('./index');
    const { makeFencedTx } = require('../../queue/testing');
    const f = fakeTx();
    const memo = createMemo({ db: f.tx, leaseMs: 1000, pollIntervalMs: 10 });
    const tx = makeFencedTx(f.tx);
    const claim = { id: 'c', key: 'k' };
    for (const [c, t] of [[null, 'x'], [{ id: 1, key: 'k' }, 'x'], [{ id: 'c' }, 'x'], [claim, undefined], [claim, 7]] as Array<[unknown, unknown]>) {
      expect(code(await rejection(memo.store(tx, c, t)))).toBe('invalid_request');
    }
    expect(code(await rejection(memo.release({ id: 'c' })))).toBe('invalid_request');
    expect(f.writes).toEqual([]);
  });
});

describe('review r1: the package boundary', () => {
  function production(dir: string): string[] {
    const out: string[] = [];
    if (!fs.existsSync(dir)) return out;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) out.push(...production(full));
      else if (/\.(ts|mts|js|mjs)$/.test(e.name) && !/\.(spec|test)\./.test(e.name)) out.push(full);
    }
    return out;
  }

  it('production files import other packages only by a declared package name, never by a relative path out of the package', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(memoRoot, 'package.json'), 'utf8'));
    const declared = new Set(Object.keys({ ...(manifest.dependencies ?? {}), ...(manifest.peerDependencies ?? {}) }));
    const files = [...production(path.join(memoRoot, 'src')), ...production(path.join(memoRoot, 'bin'))];
    expect(files.map((f) => path.relative(root, f))).toContain(path.join('packages', 'memo', 'bin', 'cleanup.ts'));
    const problems: string[] = [];
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      const specs = [...text.matchAll(/(?:from\s+|require\(\s*|import\(\s*)['"]([^'"]+)['"]/g)].map((m) => m[1]);
      for (const spec of specs) {
        const name = path.relative(root, file);
        if (spec.startsWith('.')) {
          const target = path.resolve(path.dirname(file), spec);
          if (!target.startsWith(memoRoot + path.sep)) problems.push(`${name}: relative import out of the package: ${spec}`);
        } else if (spec.startsWith('@document-translator/')) {
          const pkg = spec.split('/').slice(0, 2).join('/');
          if (!declared.has(pkg)) problems.push(`${name}: ${pkg} is not a declared dependency`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
