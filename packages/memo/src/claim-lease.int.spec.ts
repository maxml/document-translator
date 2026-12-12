import {
  setupMemoEnv,
  teardownMemoEnv,
  makeRequest,
  openMemo,
  inFenced,
  memoRows,
  claimRows,
  sleep,
  within,
  track,
  spawnChild,
  killRecorded,
} from '../test/memo-helpers';
import { readCalls, recordCall } from '../test/caller-flow';

jest.setTimeout(30000);

async function stop(child: any, handle: any) {
  try {
    await killRecorded(child.recorded);
  } catch {}
  await child.exited;
  await handle.close();
}

function expectClaimed(result: any) {
  expect(result.status).toBe('claimed');
  return result;
}

async function nthEvent(child: any, ev: string, n: number) {
  return within((async () => {
    for (;;) {
      const events = child.events.filter((event: any) => event.ev === ev);
      if (events.length >= n) return events[n - 1];
      await sleep(20);
    }
  })(), 5000, `${ev} ${n}`);
}

describe('memo claim lease', () => {
  let env: any;

  beforeAll(async () => { env = await setupMemoEnv(); });
  afterAll(async () => { await teardownMemoEnv(env); });

  it('a waiter becomes the caller after the holder is killed', async () => {
    const req = makeRequest();
    const handle = await openMemo(env);
    const child = await spawnChild(env, 'hold', {
      request: req,
      who: { itemId: 'dead', retryCount: 0 },
    });
    try {
      const first = await child.next('claimed');
      const t0 = Date.now();
      const key = first.claim.key;
      expect(await claimRows(env, key)).toHaveLength(1);
      expect(await memoRows(env, key)).toEqual([]);
      const waiter = track(handle.memo.lookupOrClaim(req, { itemId: 'w1', retryCount: 0 }));
      await sleep(1000);
      expect(waiter.isDone()).toBe(false);
      await killRecorded(child.recorded);
      const won = expectClaimed(await within(
        waiter.promise,
        env.leaseMs + env.pollMs + 2500,
        'waiter',
      ));
      const elapsed = Date.now() - t0;
      expect(elapsed).toBeGreaterThanOrEqual(env.leaseMs - 300);
      expect(elapsed).toBeLessThanOrEqual(env.leaseMs + env.pollMs + 2000);
      const third = track(handle.memo.lookupOrClaim(req, { itemId: 'w2', retryCount: 0 }));
      await sleep(1000);
      expect(third.isDone()).toBe(false);
      await inFenced(handle.app, (f) => handle.memo.store(f, won.claim, 'uk-w1'));
      expect(await within(third.promise, 2000, 'third')).toEqual({
        status: 'hit',
        text: 'uk-w1',
        waited: true,
      });
      expect((await readCalls(env.callLog)).filter((call) => call.text === req.text)).toHaveLength(1);
    } finally {
      await stop(child, handle);
    }
  });

  it('the same queue item delivered again at a later attempt gets the claim at once', async () => {
    const req = makeRequest();
    const handle = await openMemo(env);
    const child = await spawnChild(env, 'hold', {
      request: req,
      who: { itemId: 'item-9', retryCount: 0 },
    });
    try {
      const first = await child.next('claimed');
      const key = first.claim.key;
      await killRecorded(child.recorded);
      const t0 = Date.now();
      const retry = expectClaimed(await within(
        handle.memo.lookupOrClaim(req, { itemId: 'item-9', retryCount: 1 }),
        1500,
        'retry',
      ));
      expect(Date.now() - t0).toBeLessThan(1500);
      expect(retry.claim.id).not.toBe(first.claim.id);
      const claims = await claimRows(env, key);
      expect(claims).toHaveLength(1);
      expect(claims[0].claim_id).toBe(retry.claim.id);
      expect(claims[0].retry_count).toBe(1);
      const other = track(handle.memo.lookupOrClaim(req, { itemId: 'other', retryCount: 0 }));
      await sleep(800);
      expect(other.isDone()).toBe(false);
      await handle.memo.release(retry.claim);
      expectClaimed(await within(other.promise, 2000, 'other'));
    } finally {
      await stop(child, handle);
    }
  });

  it('a store arriving under a lapsed claim is refused and the entry stands', async () => {
    const req = makeRequest();
    const handle = await openMemo(env);
    const child = await spawnChild(env, 'hold', {
      request: req,
      who: { itemId: 'slow', retryCount: 0 },
    });
    try {
      const first = await child.next('claimed');
      const key = first.claim.key;
      const won = expectClaimed(await within(
        handle.memo.lookupOrClaim(req, { itemId: 'w1', retryCount: 0 }),
        env.leaseMs + env.pollMs + 2500,
        'w1',
      ));
      child.send('store uk-late-child');
      expect((await child.next('store-refused')).code).toBe('claim_lost');
      expect(await memoRows(env, key)).toEqual([]);
      const claims = await claimRows(env, key);
      expect(claims).toHaveLength(1);
      expect(claims[0].claim_id).toBe(won.claim.id);
      await inFenced(handle.app, (f) => handle.memo.store(f, won.claim, 'uk-w1'));
      child.send('store uk-late-child');
      const second = await nthEvent(child, 'store-refused', 2);
      expect(second.code).toBe('claim_lost');
      const rows = await memoRows(env, key);
      expect(rows).toHaveLength(1);
      expect(rows[0].text).toBe('uk-w1');
    } finally {
      await stop(child, handle);
    }
  });

  it('a release arriving under a lapsed claim leaves the claim of the new holder', async () => {
    const req = makeRequest();
    const handle = await openMemo(env);
    const child = await spawnChild(env, 'hold', {
      request: req,
      who: { itemId: 'old', retryCount: 0 },
    });
    try {
      const first = await child.next('claimed');
      const key = first.claim.key;
      const won = expectClaimed(await within(
        handle.memo.lookupOrClaim(req, { itemId: 'w1', retryCount: 0 }),
        env.leaseMs + env.pollMs + 2500,
        'w1',
      ));
      await recordCall(env.callLog, { tag: 'w1', text: won.text });
      child.send('release');
      await child.next('released');
      const claims = await claimRows(env, key);
      expect(claims).toHaveLength(1);
      expect(claims[0].claim_id).toBe(won.claim.id);
      const third = track(handle.memo.lookupOrClaim(req, { itemId: 'w3', retryCount: 0 }));
      await sleep(1500);
      expect(third.isDone()).toBe(false);
      await inFenced(handle.app, (f) => handle.memo.store(f, won.claim, 'uk-w1'));
      expect(await within(third.promise, 2000, 'third')).toEqual({
        status: 'hit',
        text: 'uk-w1',
        waited: true,
      });
      const calls = (await readCalls(env.callLog)).filter((call) => call.text === req.text);
      expect(calls).toHaveLength(2);
      expect(calls.filter((call: any) => call.tag === 'w1')).toHaveLength(1);
      expect(calls.some((call: any) => call.tag === 'w3')).toBe(false);
      expect(await claimRows(env, key)).toEqual([]);
    } finally {
      await stop(child, handle);
    }
  });
});
