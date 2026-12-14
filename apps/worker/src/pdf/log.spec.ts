import { logPdfRun } from './log';

function lineOf(event: Parameters<typeof logPdfRun>[0], fields: Record<string, string | number | boolean | null>): Record<string, unknown> {
  const writes: string[] = [];
  const spy = jest.spyOn(process.stdout, 'write').mockImplementation(((chunk: string | Uint8Array) => { writes.push(String(chunk)); return true; }) as typeof process.stdout.write);
  try {
    logPdfRun(event, { jobId: 'j1', runId: 'r1', ...fields });
  } finally {
    spy.mockRestore();
  }
  return JSON.parse(writes.join('').trim()) as Record<string, unknown>;
}

describe('a PDF run line', () => {
  test('pdf_run_failed is an error line with its code as err.code, so the runbook grep finds it', () => {
    const line = lineOf('pdf_run_failed', { code: 'storage_full', seconds: 3 });
    expect(line).toMatchObject({ event: 'pdf_run_failed', level: 'error', err: { code: 'storage_full' }, code: 'storage_full', job_id: 'j1', run_id: 'r1' });
  });

  test('the other events keep their shape: no level, no err', () => {
    for (const event of ['pdf_run_started', 'pdf_run_ended', 'pdf_run_retry'] as const) {
      const line = lineOf(event, { asked: 1 });
      expect(line.level).toBeUndefined();
      expect(line.err).toBeUndefined();
    }
  });
});
