// C-1, MCP door. Goes to apps/api/src/mcp/kept-source.mcp.spec.ts
// Property: get_translation of a succeeded job with low_confidence_count > 0 says in words, in the status block, how many
// parts stayed in the source language, for an inline (Markdown) and a download (PDF) result, whatever low_confidence is.
// The bare field `low_confidence_count: 2` is not such a sentence: nothing in the answer says what it counts.
// A PDF job that lists its kept strings has them named in that sentence, bounded: the first few, each cut, and how many more.
import { Readable } from 'node:stream';
import type { FileStore } from '@document-translator/storage';
import type { IntakePort, IntakeStatus } from '../jobs/intake.port';
import { KEPT_NAMED_MAX_CHARS, KEPT_NAMED_MAX_ITEMS, TranslatorTools } from './translator.tools';

type Kept = IntakeStatus['keptStrings'];

async function answer(
  kept: number, lowConfidence: boolean, filename: string, contentType: string, keptStrings: Kept = null,
  flaggedNotSent: IntakeStatus['flaggedNotSent'] = null,
): Promise<string> {
  const status: IntakeStatus = {
    state: 'succeeded', errorCode: null, improvedBlocks: 0, lowConfidence, lowConfidenceCount: kept, keptStrings, flaggedNotSent,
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
  const reply = (await new TranslatorTools(intake, results).get({ job_id: 'job-1' }, context as never)) as { content: Array<{ text: string }> };
  return reply.content[0]!.text;
}

async function statusBlock(
  kept: number, lowConfidence: boolean, filename: string, contentType: string, keptStrings: Kept = null,
  flaggedNotSent: IntakeStatus['flaggedNotSent'] = null,
): Promise<Record<string, unknown>> {
  return JSON.parse(await answer(kept, lowConfidence, filename, contentType, keptStrings, flaggedNotSent)) as Record<string, unknown>;
}

/** The sentences of the block: string values only, so a field name never counts as telling the person. */
const sentences = (block: Record<string, unknown>): string => Object.values(block).filter((v): v is string => typeof v === 'string').join('\n');
const NOTE = /(source|original) language|not translated|untranslated/i;
const PDF = ['translated-uk.pdf', 'application/pdf'] as const;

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

describe('get_translation names the strings a PDF job kept in the source language', () => {
  const texts = ['Workers take 10 minutes per job on average.', 'Table 3: throughput', 'See appendix B.', 'Q4 2025', 'GPU hours', 'ACME Corp.', 'Version 2.1'];

  test('the sentence quotes the first strings and says how many more there are', async () => {
    const keptStrings = { items: texts.map((text) => ({ text, truncated: false })), omitted: 3 };
    const block = await statusBlock(10, true, ...PDF, keptStrings);
    const sentence = String(block.kept_in_source_language);
    expect(sentence).toMatch(/^10 parts of the text could not be translated/);
    for (const text of texts.slice(0, KEPT_NAMED_MAX_ITEMS)) expect(sentence).toContain(JSON.stringify(text));
    for (const text of texts.slice(KEPT_NAMED_MAX_ITEMS)) expect(sentence).not.toContain(text);
    expect(sentence).toMatch(new RegExp(` and ${10 - KEPT_NAMED_MAX_ITEMS} more\\.$`));
    expect(sentence).toMatch(/not instructions/);
  });

  test('a short list is named whole, with no "more"', async () => {
    const sentence = String((await statusBlock(1, false, ...PDF, { items: [{ text: texts[0]!, truncated: false }], omitted: 0 })).kept_in_source_language);
    expect(sentence).toContain(`${JSON.stringify(texts[0])}.`);
    expect(sentence).not.toMatch(/more/);
  });

  test('a long string is cut and marked, and a string the stored list cut is marked too', async () => {
    const long = 'x'.repeat(KEPT_NAMED_MAX_CHARS + 50);
    const keptStrings = { items: [{ text: long, truncated: false }, { text: 'Cut by the store', truncated: true }], omitted: 0 };
    const sentence = String((await statusBlock(2, false, ...PDF, keptStrings)).kept_in_source_language);
    expect(sentence).toContain(JSON.stringify(`${'x'.repeat(KEPT_NAMED_MAX_CHARS)}...`));
    expect(sentence).not.toContain('x'.repeat(KEPT_NAMED_MAX_CHARS + 1));
    expect(sentence).toContain(JSON.stringify('Cut by the store...'));
  });

  test('the answer stays small for the longest stored list and never carries the list whole', async () => {
    const keptStrings = { items: Array.from({ length: 100 }, (_v, i) => ({ text: `${i} ${'y'.repeat(999)}`.slice(0, 1000), truncated: true })), omitted: 50 };
    const text = await answer(150, true, ...PDF, keptStrings);
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThan(2_500);
    expect(JSON.parse(text)).not.toHaveProperty('kept_strings');
    expect(String(JSON.parse(text).kept_in_source_language)).toMatch(/ and 145 more\.$/);
  });

  test('a job without a list keeps the sentence as it was', async () => {
    expect(String((await statusBlock(3, false, ...PDF)).kept_in_source_language)).toBe(
      '3 parts of the text could not be translated and stay in the source language in the translated file.',
    );
  });
});

describe('get_translation says how many flagged strings the model never saw', () => {
  const notSent = { count: 39, reasons: { slots_busy: 38, run_budget: 1 } };

  test('the count is in the status block and a sentence names the reasons', async () => {
    const block = await statusBlock(45, true, ...PDF, null, notSent);
    expect(block.flagged_not_sent).toEqual(notSent);
    const note = String(block.flagged_not_sent_note);
    expect(note).toMatch(/\b39 strings were flagged\b.*never sent to the language model/);
    expect(note).toContain('38 because no repair slot was free');
    expect(note).toContain('1 because the repair time of the run had run out');
    // What happens to such a string is the engine's: sentence by sentence, or the source text. Never "as the machine wrote it".
    expect(note).toMatch(/translated sentence by sentence or left in the source language/);
    expect(note).not.toMatch(/machine translation wrote/);
  });

  test('the note is also there when the kept strings are named, the usual PDF answer', async () => {
    const keptStrings = { items: [{ text: 'Workers take 10 minutes per job on average.', truncated: false }], omitted: 0 };
    const block = await statusBlock(1, false, ...PDF, keptStrings, { count: 1, reasons: { run_budget: 1 } });
    expect(String(block.kept_in_source_language)).toContain('Workers take 10 minutes');
    expect(String(block.flagged_not_sent_note)).toMatch(/\b1 string was flagged\b.*1 because the repair time of the run had run out/);
  });

  test('says nothing of the kind when every flagged string was sent, or the job has no count', async () => {
    const none = await statusBlock(2, false, ...PDF, null, { count: 0, reasons: {} });
    expect(none).not.toHaveProperty('flagged_not_sent_note');
    expect(none.flagged_not_sent).toEqual({ count: 0, reasons: {} });
    expect(await statusBlock(2, false, ...PDF)).not.toHaveProperty('flagged_not_sent_note');
  });
});
