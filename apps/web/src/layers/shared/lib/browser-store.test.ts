import { describe, expect, it } from 'vitest';
import { forgetEverything, forgetJob, forgetOtherAccounts, storeEpoch, recalledLanguages, recentJobs, rememberJob, rememberLanguages } from './browser-store';

// jsdom has no IndexedDB, which is the case of a browser that refuses it: remembering must stay silent and empty
// and must never throw into a screen. The real store is exercised in a browser by apps/web/e2e/translator.spec.ts.
describe('the browser store without IndexedDB', () => {
  it('remembers nothing and reads nothing, without an error', async () => {
    expect(typeof indexedDB).toBe('undefined');
    await expect(rememberJob({ id: 'j', accountId: 'a', fileName: 'f.md', sourceLanguage: 'en', targetLanguage: 'uk', createdAt: 1 })).resolves.toBeUndefined();
    await expect(rememberLanguages({ sourceLanguage: 'en', targetLanguage: 'uk' })).resolves.toBeUndefined();
    await expect(recentJobs('a')).resolves.toEqual([]);
    await expect(recalledLanguages()).resolves.toBeUndefined();
    await expect(forgetEverything()).resolves.toBeUndefined();
    await expect(forgetOtherAccounts('a')).resolves.toBeUndefined();
    await expect(forgetJob('j')).resolves.toBeUndefined();
  });

  it('counts every wipe, so work begun before a sign out can see that it happened', async () => {
    const before = storeEpoch();
    await forgetEverything();
    expect(storeEpoch()).toBe(before + 1);
    await rememberLanguages({ sourceLanguage: 'en', targetLanguage: 'uk' });
    await forgetOtherAccounts('a');
    expect(storeEpoch()).toBe(before + 1);
  });

  it('never touches localStorage', async () => {
    await rememberLanguages({ sourceLanguage: 'en', targetLanguage: 'uk' });
    expect(window.localStorage.length).toBe(0);
  });
});
