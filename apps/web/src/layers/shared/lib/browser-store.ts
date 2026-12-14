// What this browser remembers between visits, kept in IndexedDB (never localStorage): the translations this
// browser started, so a closed tab or a reload can go back to a job in flight, and the last language pair chosen.
// The server stays the only record of a job; this is a list of ids and labels, never a token and never file content.
// Every function answers quietly when IndexedDB is missing or refuses (some private modes), because remembering is a
// convenience and must never stop a translation.

const DATABASE = 'document-translator-web';
const VERSION = 1;
const JOBS = 'jobs';
const PREFERENCES = 'preferences';
const LANGUAGES_KEY = 'languages';
const KEEP = 8;

export interface RememberedJob {
  id: string;
  accountId: string;
  fileName: string;
  sourceLanguage: string;
  targetLanguage: string;
  createdAt: number;
}

export interface RememberedLanguages {
  sourceLanguage: string;
  targetLanguage: string;
}

function open(): Promise<IDBDatabase | undefined> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(undefined);
      return;
    }
    try {
      const request = indexedDB.open(DATABASE, VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(JOBS)) database.createObjectStore(JOBS, { keyPath: 'id' });
        if (!database.objectStoreNames.contains(PREFERENCES)) database.createObjectStore(PREFERENCES, { keyPath: 'key' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(undefined);
      request.onblocked = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

function settled(transaction: IDBTransaction): Promise<boolean> {
  return new Promise((resolve) => {
    transaction.oncomplete = () => resolve(true);
    transaction.onerror = () => resolve(false);
    transaction.onabort = () => resolve(false);
  });
}

function read<T>(request: IDBRequest<T>): Promise<T | undefined> {
  return new Promise((resolve) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(undefined);
  });
}

/** Writes one translation this browser started, and drops the oldest ones past the limit. */
export async function rememberJob(job: RememberedJob): Promise<void> {
  const database = await open();
  if (database === undefined) return;
  try {
    const transaction = database.transaction(JOBS, 'readwrite');
    const store = transaction.objectStore(JOBS);
    store.put(job);
    const all = (await read(store.getAll())) as RememberedJob[] | undefined;
    const stale = [...(all ?? []), job]
      .filter((item, index, list) => list.findIndex((other) => other.id === item.id) === index)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(KEEP);
    for (const item of stale) store.delete(item.id);
    await settled(transaction);
  } catch {
    // Remembering is best effort.
  } finally {
    database.close();
  }
}

/** The translations this browser started for one account, newest first. */
export async function recentJobs(accountId: string): Promise<RememberedJob[]> {
  const database = await open();
  if (database === undefined) return [];
  try {
    const all = (await read(database.transaction(JOBS, 'readonly').objectStore(JOBS).getAll())) as RememberedJob[] | undefined;
    return (all ?? []).filter((job) => job.accountId === accountId).sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  } finally {
    database.close();
  }
}

export async function rememberLanguages(languages: RememberedLanguages): Promise<void> {
  const database = await open();
  if (database === undefined) return;
  try {
    const transaction = database.transaction(PREFERENCES, 'readwrite');
    transaction.objectStore(PREFERENCES).put({ key: LANGUAGES_KEY, ...languages });
    await settled(transaction);
  } catch {
    // Best effort.
  } finally {
    database.close();
  }
}

export async function recalledLanguages(): Promise<RememberedLanguages | undefined> {
  const database = await open();
  if (database === undefined) return undefined;
  try {
    const row = (await read(database.transaction(PREFERENCES, 'readonly').objectStore(PREFERENCES).get(LANGUAGES_KEY))) as
      | (RememberedLanguages & { key: string })
      | undefined;
    if (row === undefined) return undefined;
    return { sourceLanguage: String(row.sourceLanguage ?? ''), targetLanguage: String(row.targetLanguage ?? '') };
  } catch {
    return undefined;
  } finally {
    database.close();
  }
}

/** Drops one remembered job, for example one the API no longer shows to this account. */
export async function forgetJob(id: string): Promise<void> {
  const database = await open();
  if (database === undefined) return;
  try {
    const transaction = database.transaction(JOBS, 'readwrite');
    transaction.objectStore(JOBS).delete(id);
    await settled(transaction);
  } catch {
    // Best effort.
  } finally {
    database.close();
  }
}

/**
 * Keeps the remembered jobs of one account and drops every other account's. A session can end without a sign out (it
 * expires, or another tab signs out), and the next person to sign in on this browser must not inherit, or leave on
 * disk, the file names of the one before.
 */
export async function forgetOtherAccounts(accountId: string): Promise<void> {
  const database = await open();
  if (database === undefined) return;
  try {
    const transaction = database.transaction(JOBS, 'readwrite');
    const store = transaction.objectStore(JOBS);
    const all = (await read(store.getAll())) as RememberedJob[] | undefined;
    for (const job of all ?? []) if (job.accountId !== accountId) store.delete(job.id);
    await settled(transaction);
  } catch {
    // Best effort.
  } finally {
    database.close();
  }
}

// Counts the wipes of this store in this page. Work that started before a wipe and would write after it (a job
// remembered in the background while the person signs out) compares the count and writes nothing.
let wipes = 0;
export function storeEpoch(): number {
  return wipes;
}

/** Signing out leaves nothing of the account on this browser. */
export async function forgetEverything(): Promise<void> {
  wipes += 1;
  const database = await open();
  if (database === undefined) return;
  try {
    const transaction = database.transaction([JOBS, PREFERENCES], 'readwrite');
    transaction.objectStore(JOBS).clear();
    transaction.objectStore(PREFERENCES).clear();
    await settled(transaction);
  } catch {
    // Best effort.
  } finally {
    database.close();
  }
}
