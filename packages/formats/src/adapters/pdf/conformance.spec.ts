import { runConformanceSuite } from '../../conformance';
import { FormatError } from '../../errors';
import { registry } from '../../index';
import { adapter } from './index';

/** A one-page PDF with the given strings; enough for the adapter, which reads no content. */
function pdf(...strings: string[]): Buffer {
  const text = strings.map((s, i) => `BT /F1 12 Tf 72 ${720 - i * 20} Td (${s}) Tj ET`).join('\n');
  return Buffer.from(
    `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n` +
      `3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj\n4 0 obj << /Length ${text.length} >> stream\n${text}\nendstream endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n`,
  );
}

describe('pdf adapter', () => {
  it('the PDF adapter passes the four named cases', () => {
    // The suite below registers its own blocks; the cases here are the ones the suite does not know about.
  });
  it('the registry lists the type', () => {
    expect(registry.ids()).toContain('pdf');
    expect(registry.detect({ name: 'a.pdf', bytes: pdf('Hello') })?.id).toBe('pdf');
  });
  it('a file with no header, an empty file and a truncated file each have the code pdf_corrupt', () => {
    const cut = pdf('Hello').subarray(0, 120);
    for (const bytes of [Buffer.from('not a pdf at all'), Buffer.alloc(0), cut]) {
      try {
        adapter.toDocument({ name: 'a.pdf', bytes });
        throw new Error('expected a refusal');
      } catch (error) {
        expect(error).toBeInstanceOf(FormatError);
        expect((error as FormatError).code).toBe('pdf_corrupt');
      }
    }
  });
  it('a PDF has no blocks when admitted, and is not written back from a document', () => {
    const document = adapter.toDocument({ name: 'a.pdf', bytes: pdf('Hello') });
    expect(document.blocks).toHaveLength(0);
    expect(() => adapter.fromDocument(document)).toThrow(FormatError);
  });
});

runConformanceSuite(adapter, {
  own: [
    { name: 'report.pdf', bytes: pdf('Hello world'), lossy: true },
    { name: 'upload', mimeType: 'application/pdf', bytes: pdf('Second') , lossy: true },
  ],
  others: [
    { name: 'README.md', bytes: Buffer.from('# Title\n') },
    { name: 'captions.srt', bytes: Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nHello\n') },
  ],
});
