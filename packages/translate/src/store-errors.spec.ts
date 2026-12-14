// Hostile review round 2 of PR #40: what did the storage_full mapping in finalize move?
// The same harness as storage-full.spec.ts, with other errors a result put can end with.
jest.mock('./data', () => ({
  loadJob: async () => ({ id: 'j', state: 'running', sourceLanguage: 'en', targetLanguage: 'uk' }),
  loadDocument: async () => ({ documentId: 'd', unitsComplete: true, outputKey: null, document: { meta: {}, block: () => undefined } }),
  loadUnits: async () => [],
}));
jest.mock('@document-translator/units', () => ({ splitDocument: () => [], joinUnits: () => new Map() }));
jest.mock('@document-translator/accepted-translation', () => ({
  acceptTranslation: () => ({ ok: true }),
  attachAccepted: (d: unknown) => d,
  judgeUnchanged: () => ({ largelyUnchanged: false, unchanged: [] }),
}));
jest.mock('@document-translator/formats', () => {
  class FormatError extends Error { constructor(public code: string) { super(code); } }
  return { FormatError, writeDocument: () => 'translated' };
});
jest.mock('@document-translator/memo', () => ({ memoKey: () => 'k' }));

import { StorageError } from '@document-translator/storage';
import { errorText } from '@document-translator/shared-types';
import { handleFinalize } from './finalize';

async function finalizeWith(put: () => Promise<never>): Promise<{ code: unknown; written: string }> {
  const transitions: unknown[][] = [];
  const tx = { $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => { if (strings.join('?').includes('transition_job')) transitions.push(values); return Promise.resolve(1); } };
  const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  const deps = {
    db: {},
    deadlines: { base: { FENCED_TX_ROWS: 50 } },
    memo: { peek: async () => null },
    queue: { fencedWrite: async (_h: unknown, fn: (t: unknown) => Promise<void>) => fn(tx), complete: async () => undefined },
    resultStore: { put, delete: async () => undefined },
    lowConfidenceShare: 0.2,
  };
  let written = '';
  try {
    await handleFinalize(deps as never, { data: { jobId: 'j' } } as never);
  } finally {
    // Read before the restore: restoring a spy clears its recorded calls.
    written = stderr.mock.calls.map((c) => String(c[0])).join('');
    stderr.mockRestore();
  }
  return { code: transitions[0]?.[1], written };
}

const enospc = (): Error => Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC', errno: -28 });

describe('round 2: a result put that fails for lack of space must not blame the document', () => {
  // The driver maps an ENOSPC of the file system to storage_full itself (packages/storage/src/enospc.spec.ts), so this is
  // what a real ENOSPC during the write reaches the finalize stage as.
  test('a real ENOSPC during the write (driver: storage_full with an ENOSPC cause) ends the job with a code that does not tell the user to report the document', async () => {
    const { code } = await finalizeWith(async () => { throw new StorageError('storage_full', { cause: enospc() }); });
    const text = errorText(String(code));
    expect(text).toBeDefined();
    expect(`${text?.message} ${text?.next_step}`).not.toMatch(/report the document/i);
  });

  test('an EDQUOT (volume quota, not the floor) is not reported as storage_full', async () => {
    const quota = Object.assign(new Error('EDQUOT: disk quota exceeded'), { code: 'EDQUOT' });
    const { code } = await finalizeWith(async () => { throw new StorageError('storage_write_failed', { cause: quota }); });
    expect(code).not.toBe('storage_full');
  });

  test('a transient error that is not a StorageError (EIO from statfs) is not mapped to storage_full', async () => {
    const eio = Object.assign(new Error('EIO: i/o error, statfs'), { code: 'EIO' });
    const { code } = await finalizeWith(async () => { throw eio; });
    expect(code).not.toBe('storage_full');
  });
});

describe('the result_store_failed line names the errno of the cause as a code, not as text', () => {
  test('cause_code is the errno, and the error message is not in the line', async () => {
    const { written } = await finalizeWith(async () => { throw new StorageError('storage_full', { cause: enospc() }); });
    const line = JSON.parse(written.split('\n').find((l) => l.includes('result_store_failed')) ?? '{}');
    expect(line.cause_code).toBe('ENOSPC');
    expect(written).not.toMatch(/no space left/i);
  });
});

describe('round 2: the operator can find the result_store_failed line the way the runbook says', () => {
  test('the line carries the worker log envelope (level error, err.code), so grep \'"level":"error"\' finds it', async () => {
    const { written } = await finalizeWith(async () => { throw new StorageError('storage_full'); });
    const line = JSON.parse(written.split('\n').find((l) => l.includes('result_store_failed')) ?? '{}');
    expect(line.level).toBe('error');
    expect(line.err).toEqual({ code: 'storage_full' });
  });
});
