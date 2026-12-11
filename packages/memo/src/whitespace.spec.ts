import { readCalls } from '../test/caller-flow';
import {
  inFenced,
  makeRequest,
  memoModule,
  memoRows,
  openMemo,
  setupMemoEnv,
  teardownMemoEnv,
} from '../test/memo-helpers';

type Env = Awaited<ReturnType<typeof setupMemoEnv>>;

let env: Env;
let seq = 0;

const holder = () => ({ itemId: 'w' + String(++seq), retryCount: 0 });

describe('memo whitespace', () => {
  beforeAll(async () => {
    env = await setupMemoEnv();
  });
  afterAll(async () => {
    await teardownMemoEnv(env);
  });

  it('boundary whitespace is kept out of the key and restored on the result', async () => {
    const core = 'use npm test now ' + makeRequest().text;
    const reqA = makeRequest({ text: '  ' + core + ' \n' });
    const handle = await openMemo(env);
    try {
      const { memo, app } = handle;
      const first: any = await memo.lookupOrClaim(reqA, holder());
      expect(first.status).toBe('claimed');
      expect(first.text).toBe(core);
      const key = memoModule().memoKey(makeRequest({ ...reqA, text: core }));
      expect(first.claim.key).toBe(key);
      const engineText = 'uk: ' + core;
      const stored: any = await inFenced(app, (f: any) => memo.store(f, first.claim, engineText));
      expect(stored.text).toBe('  uk: ' + core + ' \n');
      const rows = await memoRows(env, key);
      expect(rows).toHaveLength(1);
      expect(rows[0].text).toBe(engineText);
      const cases = [
        [core + '\n', '', '\n'],
        ['\t' + core, '\t', ''],
        [core, '', ''],
        ['\r\n' + core + '\r\n', '\r\n', '\r\n'],
      ];
      for (const [text, lead, trail] of cases) {
        const hit: any = await memo.lookupOrClaim(makeRequest({ ...reqA, text }), holder());
        expect(hit.status).toBe('hit');
        expect(hit.text).toBe(lead + engineText + trail);
      }
      expect(await memoRows(env, key)).toHaveLength(1);
      expect(readCalls(env.callLog)).toHaveLength(0);
    } finally {
      await handle.close();
    }
  });

  it('inline code at an edge keeps its backticks and shares one row', async () => {
    const bt = String.fromCharCode(96);
    const u = makeRequest().text;
    const bare = bt + 'x ' + u + bt + ' is ' + bt + 'y' + bt;
    const reqA = makeRequest({ text: bare + '  ' });
    const handle = await openMemo(env);
    try {
      const { memo, app } = handle;
      const first: any = await memo.lookupOrClaim(reqA, holder());
      expect(first.status).toBe('claimed');
      expect(first.text).toBe(bare);
      expect(first.text.startsWith(bt) && first.text.endsWith(bt)).toBe(true);
      const engineText = 'uk-code ' + u;
      await inFenced(app, (f: any) => memo.store(f, first.claim, engineText));
      const second: any = await memo.lookupOrClaim(makeRequest({ ...reqA, text: '\n' + bare }), holder());
      expect(second.status).toBe('hit');
      expect(second.text).toBe('\n' + engineText);
      expect(await memoRows(env, first.claim.key)).toHaveLength(1);
    } finally {
      await handle.close();
    }
  });

  it('inner whitespace is not touched and separates rows', async () => {
    const u = makeRequest().text;
    const reqA = makeRequest({ text: 'a  b ' + u });
    const reqB = makeRequest({ ...reqA, text: 'a b ' + u });
    const handle = await openMemo(env);
    try {
      const { memo } = handle;
      const a: any = await memo.lookupOrClaim(reqA, holder());
      const b: any = await memo.lookupOrClaim(reqB, holder());
      expect(a.status).toBe('claimed');
      expect(b.status).toBe('claimed');
      expect(a.claim.key).not.toBe(b.claim.key);
      await memo.release(a.claim);
      await memo.release(b.claim);
      expect(await memoRows(env, a.claim.key)).toHaveLength(0);
      expect(await memoRows(env, b.claim.key)).toHaveLength(0);
    } finally {
      await handle.close();
    }
  });

  it('the engine receives the original core text while the key is normalised', async () => {
    const u = makeRequest().text;
    const nfd = 'caf' + String.fromCodePoint(0x65, 0x301) + ' ' + u;
    const nfc = 'caf' + String.fromCodePoint(0xe9) + ' ' + u;
    const pairs = [
      [nfd, nfc],
      ['one\r\ntwo ' + u, 'one\ntwo ' + u],
    ];
    const handle = await openMemo(env);
    try {
      const { memo, app } = handle;
      const base = makeRequest();
      for (const [firstText, secondText] of pairs) {
        const first: any = await memo.lookupOrClaim({ ...base, text: firstText }, holder());
        expect(first.status).toBe('claimed');
        expect(Array.from(first.text)).toEqual(Array.from(firstText));
        const engineText = 'uk ' + firstText.length + ' ' + u;
        await inFenced(app, (f: any) => memo.store(f, first.claim, engineText));
        const second: any = await memo.lookupOrClaim({ ...base, text: secondText }, holder());
        expect(second.status).toBe('hit');
        expect(second.text).toBe(engineText);
      }
    } finally {
      await handle.close();
    }
  });

  it('the text the engine returned is stored without any change', async () => {
    const u = makeRequest().text;
    const engineText = '  uk: ' + u + '  ';
    const reqA = makeRequest({ text: ' x ' + u });
    const handle = await openMemo(env);
    try {
      const { memo, app } = handle;
      const first: any = await memo.lookupOrClaim(reqA, holder());
      expect(first.status).toBe('claimed');
      const stored: any = await inFenced(app, (f: any) => memo.store(f, first.claim, engineText));
      expect(stored.text).toBe(' ' + engineText);
      const rows = await memoRows(env, first.claim.key);
      expect(rows).toHaveLength(1);
      expect(rows[0].text).toBe(engineText);
      const later: any = await memo.lookupOrClaim(makeRequest({ ...reqA, text: 'x ' + u + ' ' }), holder());
      expect(later.status).toBe('hit');
      expect(later.text).toBe(engineText + ' ');
    } finally {
      await handle.close();
    }
  });
});
