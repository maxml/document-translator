import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { FileStore } from '@document-translator/storage';
import type { IntakePort, IntakeStatus } from '../jobs/intake.port';
import { TranslatorTools } from './translator.tools';

// A PDF job through the MCP door: the binary result is never put into a tool answer, whatever its size, and the
// download command names the file as a PDF. No database: the intake port is a stand-in that answers one job.
const PDF_BYTES = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from([0xe2, 0xe3, 0xcf, 0xd3, 0x00, 0xff]), Buffer.from('\n%%EOF\n')]);

const SUCCEEDED: IntakeStatus = {
  state: 'succeeded',
  errorCode: null,
  improvedBlocks: 0,
  lowConfidence: false,
  lowConfidenceCount: 0,
  keptStrings: null,
  flaggedNotSent: null,
  units: [],
  strings: { asked: 0, answered: 0 },
  lastEvent: null,
  sourceLanguage: 'en',
  sourceLanguageOrigin: 'user',
};

function toolsFor(output: { filename: string; contentType: string; bytes: Buffer }): TranslatorTools {
  const intake: IntakePort = {
    submit: async () => ({ jobId: 'job-1', created: true }),
    getStatus: async () => SUCCEEDED,
    getOutput: async () => ({ stream: Readable.from([output.bytes]), filename: output.filename, contentType: output.contentType }),
    listRecent: async () => [],
  };
  const results = async (): Promise<FileStore> => {
    throw new Error('the result store is not used: the intake hands the stream over');
  };
  return new TranslatorTools(intake, results);
}

const context = { request: { principal: { accountId: 'account-1' }, headers: { host: 'localhost:4000' } } };

async function answerTexts(tools: TranslatorTools): Promise<string[]> {
  const answer = (await tools.get({ job_id: 'job-1' }, context as never)) as { content: Array<{ text: string }> };
  return answer.content.map((block) => block.text);
}

describe('get_translation for a PDF job', () => {
  test('returns the download command with the PDF content type and never the bytes', async () => {
    const texts = await answerTexts(toolsFor({ filename: 'translated-uk.pdf', contentType: 'application/pdf', bytes: PDF_BYTES }));
    expect(texts).toHaveLength(1);
    const body = JSON.parse(texts[0]!) as Record<string, string>;
    expect(body.result).toBe('download');
    expect(body.content_type).toBe('application/pdf');
    expect(body.filename).toBe('translated-uk.pdf');
    expect(body.reason).toMatch(/binary/);
    expect(body.command).toContain("-o 'translated-uk.pdf'");
    expect(body.command).toContain('/jobs/job-1/output');
    expect(body.command).toContain('$DOCUMENT_TRANSLATOR_TOKEN');
    expect(texts[0]).not.toContain('%PDF');
  });

  test('a PDF result is a download even when it is far below the inline limit', async () => {
    // The inline limit is 50000 bytes by default; this file is a few bytes. The decision is the content type, not the size.
    expect(PDF_BYTES.length).toBeLessThan(100);
    const texts = await answerTexts(toolsFor({ filename: 'translated-de.pdf', contentType: 'application/pdf', bytes: PDF_BYTES }));
    expect(JSON.parse(texts[0]!)).toMatchObject({ result: 'download' });
  });

  test('a Markdown result of the same size still comes back inline', async () => {
    const texts = await answerTexts(toolsFor({ filename: 'translated-uk.md', contentType: 'text/markdown; charset=utf-8', bytes: Buffer.from('# Привіт\n') }));
    expect(texts).toHaveLength(2);
    expect(JSON.parse(texts[0]!)).toMatchObject({ result: 'inline' });
    expect(texts[1]).toBe('# Привіт\n');
  });
});

describe('get_translation says in words when blocks stayed in the source language', () => {
  const withKept = (count: number): TranslatorTools => {
    const intake: IntakePort = {
      submit: async () => ({ jobId: 'job-1', created: true }),
      getStatus: async () => ({ ...SUCCEEDED, lowConfidence: count > 0, lowConfidenceCount: count }),
      getOutput: async () => ({ stream: Readable.from([PDF_BYTES]), filename: 'translated-uk.pdf', contentType: 'application/pdf' }),
      listRecent: async () => [],
    };
    return new TranslatorTools(intake, async () => {
      throw new Error('not used');
    });
  };

  test('a PDF result with kept blocks gives the count and a sentence that says they stayed in the source language', async () => {
    const [first] = await answerTexts(withKept(3));
    const body = JSON.parse(first!) as Record<string, unknown>;
    expect(body.low_confidence_count).toBe(3);
    expect(String(body.kept_in_source_language)).toBe('3 parts of the text could not be translated and stay in the source language in the translated file.');
  });

  test('one block is named in the singular', async () => {
    const [first] = await answerTexts(withKept(1));
    expect(String(JSON.parse(first!).kept_in_source_language)).toBe('1 part of the text could not be translated and stays in the source language in the translated file.');
  });

  test('a result with nothing kept carries no such sentence', async () => {
    const [first] = await answerTexts(withKept(0));
    expect(JSON.parse(first!)).not.toHaveProperty('kept_in_source_language');
  });

  test('when every part was kept it says nothing was translated, not "some parts"', async () => {
    const intake: IntakePort = {
      submit: async () => ({ jobId: 'job-1', created: true }),
      getStatus: async () => ({
        ...SUCCEEDED, lowConfidence: true, lowConfidenceCount: 4, units: [{ state: 'done', count: 4 }] as IntakeStatus['units'],
      }),
      getOutput: async () => ({ stream: Readable.from([Buffer.from('# Title\n')]), filename: 'translated-uk.md', contentType: 'text/markdown; charset=utf-8' }),
      listRecent: async () => [],
    };
    const [first] = await answerTexts(new TranslatorTools(intake, async () => { throw new Error('not used'); }));
    const sentence = String(JSON.parse(first!).kept_in_source_language);
    // The same sentence the web page shows for a job in which every part stayed in the source language.
    expect(sentence).toBe('Nothing was translated: every part of the text stayed in the source language, so the file is the original text.');
    expect(sentence).not.toMatch(/some/i);
  });

  test('list_translations gives the count and the same sentence for a succeeded job, and none for a job with nothing kept', async () => {
    const intake: IntakePort = {
      submit: async () => ({ jobId: 'job-1', created: true }),
      getStatus: async () => SUCCEEDED,
      getOutput: async () => { throw new Error('not used'); },
      listRecent: async () => [
        { jobId: 'a', state: 'succeeded', targetLanguage: 'uk', sourceLanguage: 'en', errorCode: null, lowConfidenceCount: 3, createdAt: new Date(0) },
        { jobId: 'b', state: 'succeeded', targetLanguage: 'uk', sourceLanguage: 'en', errorCode: null, lowConfidenceCount: 0, createdAt: new Date(0) },
        { jobId: 'c', state: 'running', targetLanguage: 'uk', sourceLanguage: 'en', errorCode: null, lowConfidenceCount: 0, createdAt: new Date(0) },
      ],
    };
    const answer = (await new TranslatorTools(intake, async () => { throw new Error('not used'); }).list({ limit: 10 }, context as never)) as {
      content: Array<{ text: string }>;
    };
    const rows = (JSON.parse(answer.content[0]!.text) as { translations: Array<Record<string, unknown>> }).translations;
    expect(rows[0]).toMatchObject({ job_id: 'a', low_confidence_count: 3 });
    expect(String(rows[0]!.kept_in_source_language)).toBe('3 parts of the text could not be translated and stay in the source language in the translated file.');
    expect(rows[1]).toMatchObject({ job_id: 'b', low_confidence_count: 0 });
    expect(rows[1]).not.toHaveProperty('kept_in_source_language');
    expect(rows[2]).not.toHaveProperty('kept_in_source_language');
  });

  test('an inline Markdown result says it too', async () => {
    const intake: IntakePort = {
      submit: async () => ({ jobId: 'job-1', created: true }),
      getStatus: async () => ({ ...SUCCEEDED, lowConfidence: true, lowConfidenceCount: 2 }),
      getOutput: async () => ({ stream: Readable.from([Buffer.from('# Title\n')]), filename: 'translated-uk.md', contentType: 'text/markdown; charset=utf-8' }),
      listRecent: async () => [],
    };
    const tools = new TranslatorTools(intake, async () => {
      throw new Error('not used');
    });
    const [first] = await answerTexts(tools);
    expect(String(JSON.parse(first!).kept_in_source_language)).toBe('2 parts of the text could not be translated and stay in the source language in the translated file.');
  });
});

describe('the texts of the tools', () => {
  const source = readFileSync(join(__dirname, 'translator.tools.ts'), 'utf8');

  test('say that a PDF is translated and travels as a file, and do not claim Markdown and text only', () => {
    expect(source).toMatch(/PDF/);
    expect(source).not.toMatch(/Markdown and plain text only|only Markdown|Markdown or text only/i);
    // The text argument is for Markdown; a PDF goes by the command. Plain text is not a format of the product.
    expect(source).toMatch(/short Markdown document[^']*PDF/);
    expect(source).not.toMatch(/plain[- ]text (is|are) translated|Markdown or plain/i);
  });
});
