import { setupMemoEnv, teardownMemoEnv, makeRequest, openMemo, inFenced, memoRows, claimRows } from '../test/memo-helpers';

describe('memo miss on any changed key field', () => {
  let env: Awaited<ReturnType<typeof setupMemoEnv>>;
  beforeAll(async () => { env = await setupMemoEnv(); });
  afterAll(async () => { await teardownMemoEnv(env); });

  it('a changed key field is a miss for every field of the key', async () => {
    const handle = await openMemo(env);
    const { memo, app } = handle;
    let seq = 0;
    const holder = () => ({ itemId: 'm1-' + ++seq, retryCount: 0 });
    const miss = async (request: ReturnType<typeof makeRequest>) => { const r = await memo.lookupOrClaim(request, holder()); expect(r.status).toBe('claimed'); if (r.status !== 'claimed') throw new Error('expected claim'); await memo.release(r.claim); return r.claim; };
    try {
      const base = makeRequest();
      const first = await memo.lookupOrClaim(base, holder());
      expect(first.status).toBe('claimed');
      if (first.status !== 'claimed') throw new Error('expected claim');
      const baseClaim = first.claim;
      await inFenced(app, (f) => memo.store(f, baseClaim, 'uk: ' + base.text));
      const changes: [keyof typeof base, string][] = [['engineId', 'other'], ['imageDigest', 'sha256:' + '9'.repeat(64)], ['modelVersion', 'other'], ['source', 'de'], ['target', 'de'], ['format', 'html'], ['glossary', 'glossary-7@2']];
      for (const [field, changed] of changes) {
        const result = await memo.lookupOrClaim({ ...base, [field]: changed }, holder());
        expect(result.status).toBe('claimed');
        if (result.status !== 'claimed') throw new Error('expected claim');
        expect(result.claim.key).not.toBe(baseClaim.key);
        await memo.release(result.claim);
      }
      expect(await memoRows(env, baseClaim.key)).toHaveLength(1);
      expect(await claimRows(env)).toHaveLength(0);
      const hit = await memo.lookupOrClaim(base, holder());
      expect(hit.status).toBe('hit');
      if (hit.status === 'hit') expect(hit.text).toBe('uk: ' + base.text);
    } finally {
      await handle.close();
    }
  });

  it('two values of the glossary field are two entries and equal values are one', async () => {
    const handle = await openMemo(env);
    const { memo, app } = handle;
    let seq = 0;
    const holder = () => ({ itemId: 'm2-' + ++seq, retryCount: 0 });
    const save = async (request: ReturnType<typeof makeRequest>, text: string) => { const r = await memo.lookupOrClaim(request, holder()); expect(r.status).toBe('claimed'); if (r.status !== 'claimed') throw new Error('expected claim'); await inFenced(app, (f) => memo.store(f, r.claim, text)); return r.claim; };
    try {
      const one = makeRequest({ glossary: 'g1@1' });
      const oneClaim = await save(one, 'uk-one');
      const two = makeRequest({ glossary: 'g2@1', text: one.text });
      const twoClaim = await save(two, 'uk-two');
      expect(twoClaim.key).not.toBe(oneClaim.key);
      expect(await memoRows(env, oneClaim.key)).toHaveLength(1);
      expect(await memoRows(env, twoClaim.key)).toHaveLength(1);
      const hitOne = await memo.lookupOrClaim(one, holder());
      expect(hitOne).toMatchObject({ status: 'hit', text: 'uk-one' });
      const hitTwo = await memo.lookupOrClaim(two, holder());
      expect(hitTwo).toMatchObject({ status: 'hit', text: 'uk-two' });
      const third = makeRequest({ glossary: 'no-hint', text: one.text });
      const thirdResult = await memo.lookupOrClaim(third, holder());
      expect(thirdResult.status).toBe('claimed');
      if (thirdResult.status !== 'claimed') throw new Error('expected claim');
      expect(thirdResult.claim.key).not.toBe(oneClaim.key);
      await memo.release(thirdResult.claim);
    } finally {
      await handle.close();
    }
  });

  it('the digest and the model version are part of the key that a job reads', async () => {
    const handle = await openMemo(env);
    const { memo, app } = handle;
    let seq = 0;
    const holder = () => ({ itemId: 'm3-' + ++seq, retryCount: 0 });
    const miss = async (request: ReturnType<typeof makeRequest>) => { const r = await memo.lookupOrClaim(request, holder()); expect(r.status).toBe('claimed'); if (r.status !== 'claimed') throw new Error('expected claim'); await memo.release(r.claim); };
    try {
      const base = makeRequest();
      const version = 'libretranslate 1.10.0|models aaaa|models.lock ' + '1'.repeat(64);
      const request = { ...base, modelVersion: version };
      const first = await memo.lookupOrClaim(request, holder());
      expect(first.status).toBe('claimed');
      if (first.status !== 'claimed') throw new Error('expected claim');
      await inFenced(app, (f) => memo.store(f, first.claim, 'uk: ' + base.text));
      const same = await memo.lookupOrClaim(request, holder());
      expect(same.status).toBe('hit');
      const wrong = { ...request, modelVersion: 'libretranslate 1.10.0|models aaaa|models.lock ' + '2'.repeat(64) };
      await miss(wrong);
      const digest = { ...request, imageDigest: 'sha256:' + '8'.repeat(64) };
      await miss(digest);
    } finally {
      await handle.close();
    }
  });

  it('a hit never answers for a request whose text only looks alike', async () => {
    const handle = await openMemo(env);
    const { memo, app } = handle;
    let seq = 0;
    const holder = () => ({ itemId: 'm4-' + ++seq, retryCount: 0 });
    const miss = async (request: ReturnType<typeof makeRequest>) => { const r = await memo.lookupOrClaim(request, holder()); expect(r.status).toBe('claimed'); if (r.status !== 'claimed') throw new Error('expected claim'); await memo.release(r.claim); };
    try {
      const base = makeRequest();
      const u = base.text;
      const exact = { ...base, text: 'Hello world ' + u };
      const first = await memo.lookupOrClaim(exact, holder());
      expect(first.status).toBe('claimed');
      if (first.status !== 'claimed') throw new Error('expected claim');
      await inFenced(app, (f) => memo.store(f, first.claim, 'uk: ' + exact.text));
      for (const text of ['hello world ' + u, 'Hello  world ' + u, 'Hello world' + u, 'Hello world ' + u + '.']) await miss({ ...exact, text });
      const hit = await memo.lookupOrClaim(exact, holder());
      expect(hit.status).toBe('hit');
      if (hit.status === 'hit') expect(hit.text).toBe('uk: ' + exact.text);
    } finally {
      await handle.close();
    }
  });
});
