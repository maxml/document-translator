import { setupMemoEnv, teardownMemoEnv, makeRequest, openMemo, inFenced, memoRows } from '../test/memo-helpers';

const holder = { itemId: 'h1', retryCount: 0 };

describe('memo evict is a compare-and-delete', () => {
  let env: any;
  beforeAll(async () => {
    env = await setupMemoEnv();
  });
  afterAll(async () => {
    await teardownMemoEnv(env);
  });

  async function store(handle: any, text: string, answer: string): Promise<string> {
    const found = await handle.memo.lookupOrClaim(makeRequest({ text }), holder);
    expect(found.status).toBe('claimed');
    await inFenced(handle.app, (tx) => handle.memo.store(tx, found.claim, answer));
    return found.claim.key;
  }

  it('deletes the entry only while it holds exactly the expected text', async () => {
    const handle = await openMemo(env);
    try {
      const key = await store(handle, 'evict one', 'uk: first');
      expect(await handle.memo.peek(key)).toBe('uk: first');
      expect(await inFenced(handle.app, (tx) => handle.memo.evict(tx, key, 'uk: something else'))).toBe(false);
      expect(await memoRows(env, key)).toHaveLength(1);
      expect(await inFenced(handle.app, (tx) => handle.memo.evict(tx, key, 'uk: first'))).toBe(true);
      expect(await memoRows(env, key)).toEqual([]);
      expect(await handle.memo.peek(key)).toBeNull();
      expect(await inFenced(handle.app, (tx) => handle.memo.evict(tx, key, 'uk: first'))).toBe(false);
    } finally {
      await handle.close();
    }
  });

  it('refuses a transaction that is not fenced', async () => {
    const handle = await openMemo(env);
    try {
      await expect(handle.memo.evict({}, 'k', 'x')).rejects.toMatchObject({ code: 'not_fenced' });
    } finally {
      await handle.close();
    }
  });
});
