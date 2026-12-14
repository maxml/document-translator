// Hostile review of PR #40: README says a job whose result cannot be stored under the free floor ends `failed` with
// `unit_dead` and the cause `storage_full` is in the worker log. This drives the Markdown finalize with a result store
// that refuses with storage_full and records what the reader (job status) and the operator (log) get.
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
import { handleFinalize } from './finalize';

test('a storage_full result put on the Markdown path is reported as storage_full, or at least logged', async () => {
  const transitions: unknown[][] = [];
  const tx = { $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => { if (strings.join('?').includes('transition_job')) transitions.push(values); return Promise.resolve(1); } };
  const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  const logs = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const deps = {
    db: {},
    deadlines: { base: { FENCED_TX_ROWS: 50 } },
    memo: { peek: async () => null },
    queue: { fencedWrite: async (_h: unknown, fn: (t: unknown) => Promise<void>) => fn(tx), complete: async () => undefined },
    resultStore: { put: async () => { throw new StorageError('storage_full'); }, delete: async () => undefined },
    lowConfidenceShare: 0.2,
  };
  await handleFinalize(deps as never, { data: { jobId: 'j' } } as never);
  const written = stderr.mock.calls.map((c) => String(c[0])).join('') + logs.mock.calls.map((c) => c.join(' ')).join('');
  stderr.mockRestore();
  logs.mockRestore();
  const code = transitions[0]?.[1];
  // The job ends with the storage_full code (the service ran out of space), not with a code that blames the document,
  // and the operator's log carries the cause.
  expect(code).toBe('storage_full');
  const line = JSON.parse(written.split('\n').find((l) => l.includes('result_store_failed')) ?? '{}');
  expect(line).toMatchObject({ level: 'error', service: 'worker', event: 'result_store_failed', jobId: 'j', err: { code: 'storage_full' } });
  // No free error text in the line: the allowed fields are codes and ids.
  expect(Object.keys(line).sort()).toEqual(['err', 'event', 'jobId', 'level', 'msg', 'service', 'ts']);
});
