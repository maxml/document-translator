// C-1, MCP door. Goes to apps/api/src/mcp/kept-source.mcp.spec.ts
// Property: get_translation of a succeeded job with low_confidence_count > 0 says in words, in the status block, how many
// parts stayed in the source language, for an inline (Markdown) and a download (PDF) result, whatever low_confidence is.
// The bare field `low_confidence_count: 2` is not such a sentence: nothing in the answer says what it counts.
import { Readable } from 'node:stream';
import type { FileStore } from '@document-translator/storage';
import type { IntakePort, IntakeStatus } from '../jobs/intake.port';
import { TranslatorTools } from './translator.tools';

async function statusBlock(kept: number, lowConfidence: boolean, filename: string, contentType: string): Promise<Record<string, unknown>> {
  const status: IntakeStatus = {
    state: 'succeeded', errorCode: null, improvedBlocks: 0, lowConfidence, lowConfidenceCount: kept,
    units: [], strings: { asked: 0, answered: 0 }, lastEvent: null, sourceLanguage: 'en', sourceLanguageOrigin: 'user',
  };
  const intake: IntakePort = {
    submit: async () => ({ jobId: 'job-1', created: true }),
    getStatus: async () => status,
    getOutput: async () => ({ stream: Readable.from([Buffer.from('# body\n')]), filename, contentType }),
    listRecent: async () => [],
  };
  const results = async (): Promise<FileStore> => { throw new Error('not used'); };
  const context = { request: { principal: { accountId: 'account-1' }, headers: { host: 'localhost:4000' } } };
  const answer = (await new TranslatorTools(intake, results).get({ job_id: 'job-1' }, context as never)) as { content: Array<{ text: string }> };
  return JSON.parse(answer.content[0]!.text) as Record<string, unknown>;
}

/** The sentences of the block: string values only, so a field name never counts as telling the person. */
const sentences = (block: Record<string, unknown>): string => Object.values(block).filter((v): v is string => typeof v === 'string').join('\n');
const NOTE = /(source|original) language|not translated|untranslated/i;

describe('get_translation says how many parts stayed in the source language', () => {
  test.each([
    ['Markdown, below the share', false, 'translated-uk.md', 'text/markdown; charset=utf-8'],
    ['Markdown, above the share', true, 'translated-uk.md', 'text/markdown; charset=utf-8'],
    ['PDF, below the share', false, 'translated-uk.pdf', 'application/pdf'],
  ])('%s', async (_name, lowConfidence, filename, contentType) => {
    const block = await statusBlock(7, lowConfidence, filename, contentType);
    expect(block.low_confidence_count).toBe(7);
    expect(sentences(block)).toMatch(NOTE);
    expect(sentences(block)).toMatch(/\b7\b/);
  });

  test('says nothing of the kind when nothing was kept', async () => {
    expect(sentences(await statusBlock(0, false, 'translated-uk.md', 'text/markdown; charset=utf-8'))).not.toMatch(NOTE);
  });
});
