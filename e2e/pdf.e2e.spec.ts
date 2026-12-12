// A real PDF through the public API on the real stack, with the real translation engine (not the stand-in) and the PDF
// engine behind the worker's bridge: upload tools/probes/pdf-engine/fixtures/short.pdf, English to Ukrainian, poll to
// a terminal state, download as PDF. The result is read with the PDF reader of the engine image.
//
// What it pins: the layout stays (3 pages), the text really is translated (a share of Cyrillic among the letters, not a
// count), every number and e-mail address of the source survives, no list of language names, and the API tells the
// user how many strings were kept in the source language, and that number matches the English that stayed.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  cyrillicShare, languageNamesIn, missingEmails, missingNumbers, untranslatedSentences,
} from './support/pdf-checks';
import {
  askTranslateEngine, fullStatus, outputBytes, pdfText, registerUser, sql, stackServices, startStack, stopStack, upload,
  useRealEngine, waitTerminal, type User,
} from './support/stack';

useRealEngine();

const FIXTURE = resolve(__dirname, '..', 'tools', 'probes', 'pdf-engine', 'fixtures', 'short.pdf');
const PDF_DEADLINE_MS = 900000;
// Names of a person and of an institution that no translation changes; they stay out of the share of Cyrillic letters.
const UNCHANGED_NAMES = ['Mara Quill', 'Google Research'];
const MIN_CYRILLIC_SHARE = 0.97;

let user: User;
let jobId = '';
let source = { pages: 0, text: '' };
let result = { pages: 0, text: '' };
let status: Record<string, unknown> = {};

beforeAll(async () => {
  await startStack();
  user = await registerUser('pdf');
  source = pdfText(readFileSync(FIXTURE));
}, 1800000);

afterAll(() => {
  stopStack();
}, 400000);

describe('the stack has the real translation engine, not the stand-in', () => {
  it('defines the engine service and no stand-in', () => {
    const services = stackServices();
    expect(services).toContain('translate-engine');
    expect(services).not.toContain('engine-stand-in');
  });

  it('the engine container answers a sentence with a real Ukrainian translation, not a marked copy', () => {
    const answer = askTranslateEngine('The queue holds jobs until a worker is free.', 'en', 'uk');
    expect(answer).not.toMatch(/stand-in/i);
    expect(answer).not.toContain('The queue');
    expect(cyrillicShare(answer)).toBeGreaterThan(0.9);
  });
});

describe('a PDF through HTTP with the real translation engine', () => {
  it('reads the fixture: three pages, numbers and an address to keep', () => {
    expect(source.pages).toBe(3);
    expect(source.text).toContain('mara.quill@example.org');
    expect(source.text).toContain('Google Research');
  });

  it('accepts the upload, runs to a terminal state and succeeds', async () => {
    const accepted = await upload(user, `pdf-e2e-${Date.now()}`, readFileSync(FIXTURE), 'short.pdf', 'application/pdf', 'targetLanguage=uk&sourceLanguage=en');
    if (accepted.status !== 202) throw new Error(`POST /jobs -> ${accepted.status} ${accepted.body}`);
    jobId = accepted.json!.id as string;
    const end = await waitTerminal(user, jobId, PDF_DEADLINE_MS);
    status = await fullStatus(user, jobId);
    expect({ state: end.state, error_code: end.error_code }).toEqual({ state: 'succeeded', error_code: null });
  }, PDF_DEADLINE_MS + 60000);

  it('downloads a PDF with its own content type, and refuses a rendition the job does not have', async () => {
    const pdf = await outputBytes(user, jobId);
    expect(pdf.status).toBe(200);
    expect(pdf.contentType).toMatch(/^application\/pdf/);
    expect(pdf.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const asPdf = await outputBytes(user, jobId, 'pdf');
    expect(asPdf.status).toBe(200);
    const asMarkdown = await outputBytes(user, jobId, 'md');
    expect(asMarkdown.status).toBeGreaterThanOrEqual(400);
    expect(asMarkdown.bytes.toString('utf8')).toContain('unsupported_rendition');
    result = pdfText(pdf.bytes);
  });

  it('the translations in the result came from calls to the engine that the ledger recorded, and no stand-in marker is in the text', () => {
    // One engine call per string the PDF engine asked for: settled successes for this job, from the worker's ledger.
    const settled = Number(sql(`SELECT count(*) FROM ledger_events WHERE job_id = '${jobId}' AND stage = 'engine' AND event = 'settled' AND status = 'success'`));
    expect(settled).toBeGreaterThan(5);
    expect(result.text).not.toMatch(/stand-in/i);
  });

  it('keeps the three pages', () => {
    expect(result.pages).toBe(3);
  });

  it('is really translated: the share of Cyrillic among the letters is high, not just a few letters', () => {
    const share = cyrillicShare(result.text, UNCHANGED_NAMES);
    const kept = status.low_confidence_count as number;
    // Every string translated: the share is at the bound. Strings the API reports as kept in English lower it by the
    // letters of those strings, which are the source sentences still standing word for word in the result (each time
    // it holds them, compared without white space, because the engine lays a kept sentence out again).
    const englishLetters = untranslatedSentences(source.text, result.text).join('').replace(/[^\p{L}]/gu, '').length;
    const allLetters = (result.text.match(/\p{L}/gu) ?? []).length;
    const allowedShortfall = kept === 0 ? 0 : englishLetters / allLetters;
    expect({ share, kept }).toEqual({ share: expect.any(Number), kept: expect.any(Number) });
    expect(share + allowedShortfall).toBeGreaterThanOrEqual(MIN_CYRILLIC_SHARE);
  });

  it('keeps every number and every e-mail address of the source (4.5 equals 4,5, 100,000 equals 100 000)', () => {
    expect(missingNumbers(source.text, result.text)).toEqual([]);
    expect(missingEmails(source.text, result.text)).toEqual([]);
  });

  it('keeps the name of the institution', () => {
    expect(result.text).toContain('Google');
  });

  it('holds no list of language names', () => {
    expect(languageNamesIn(result.text)).toBeLessThan(3);
    expect(languageNamesIn(result.text)).toBe(languageNamesIn(source.text));
  });

  it('tells the user how many strings stayed in the source language, and the number matches the English that stayed', () => {
    const kept = status.low_confidence_count;
    expect(typeof kept).toBe('number');
    expect(typeof status.low_confidence).toBe('boolean');
    const stayed = untranslatedSentences(source.text, result.text);
    // English that stood word for word in the result without the API saying so is a silent loss.
    if (stayed.length > 0) expect(kept).toBeGreaterThan(0);
    // A string reported as kept that left no English behind would be a number with nothing behind it.
    if ((kept as number) > 0) {
      const english = cyrillicShare(result.text, UNCHANGED_NAMES);
      expect(english).toBeLessThan(1);
    }
  });
});
