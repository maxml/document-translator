// Reader level: get_translation of a failed job says why in words, from the catalogue. A job that ended because the
// service ran out of space says so, and does not blame the document.
import type { FileStore } from '@document-translator/storage';
import { errorText } from '@document-translator/shared-types';
import type { IntakePort, IntakeStatus } from '../jobs/intake.port';
import { TranslatorTools } from './translator.tools';

async function failedAnswer(errorCode: string | null): Promise<Record<string, unknown>> {
  const status: IntakeStatus = {
    state: 'failed', errorCode, improvedBlocks: 0, lowConfidence: false, lowConfidenceCount: 0, keptStrings: null,
    units: [], strings: { asked: 0, answered: 0 }, lastEvent: null, sourceLanguage: 'en', sourceLanguageOrigin: 'user',
  };
  const intake: IntakePort = {
    submit: async () => ({ jobId: 'job-1', created: true }),
    getStatus: async () => status,
    getOutput: async () => { throw new Error('not used'); },
    listRecent: async () => [],
  };
  const results = async (): Promise<FileStore> => { throw new Error('not used'); };
  const context = { request: { principal: { accountId: 'account-1' }, headers: { host: 'localhost:4000' } } };
  const reply = (await new TranslatorTools(intake, results).get({ job_id: 'job-1' }, context as never)) as { content: Array<{ text: string }> };
  return JSON.parse(reply.content[0]!.text) as Record<string, unknown>;
}

describe('get_translation of a failed job', () => {
  test('storage_full is reported as the service running out of space, with its message and next step', async () => {
    const text = errorText('storage_full')!;
    const block = await failedAnswer('storage_full');
    expect(block.error_code).toBe('storage_full');
    expect(block.error).toEqual({ message: text.message, next_step: text.next_step });
    expect(String(block.next)).toContain(text.message);
    expect(JSON.stringify(block)).not.toMatch(/report the document/i);
    // The text is true for a job that failed while storing its result as well as for an upload: no advice about a smaller file.
    expect(JSON.stringify(block)).not.toMatch(/smaller/i);
    expect(text.next_step).toMatch(/try again later/i);
  });

  test('a code of the catalogue always comes with its words', async () => {
    for (const code of ['unit_dead', 'translation_output_failed', 'pdf_engine_failed']) {
      const text = errorText(code)!;
      expect((await failedAnswer(code)).error).toEqual({ message: text.message, next_step: text.next_step });
    }
  });

  test('a code the catalogue does not know still points at error_code', async () => {
    const block = await failedAnswer('brand_new_failure');
    expect(block.error).toBeUndefined();
    expect(block.next).toMatch(/error_code/);
  });
});
