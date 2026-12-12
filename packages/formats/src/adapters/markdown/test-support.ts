import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { translatableBlocks } from '@document-translator/document-model';
import { attachTranslation } from '@document-translator/document-model/unchecked';
import type { Block, Document } from '@document-translator/document-model';
import { adapter } from './index';

export const fixture = (name: string): Buffer => readFileSync(join(__dirname, 'fixtures', name));
export const readmeBytes = (): Buffer => fixture('readme.md');
export const read = (bytes: Uint8Array | string, name = 'file.md'): Document =>
  adapter.toDocument({ bytes: typeof bytes === 'string' ? Buffer.from(bytes) : bytes, name });
export const write = (document: Document, language?: string): string =>
  Buffer.from(adapter.fromDocument(document, language === undefined ? undefined : { language })).toString('utf8');

/** A stand-in for a translator: upper-cases every letter of the text outside the protected spans, so what changed is visible. */
export function fakeTranslate(block: Block): string {
  let out = '';
  let at = 0;
  for (const span of block.protectedSpans) {
    out += block.text.slice(at, span.start).toUpperCase() + block.text.slice(span.start, span.end);
    at = span.end;
  }
  return out + block.text.slice(at).toUpperCase();
}

export function translateAll(document: Document, language = 'uk', translate: (block: Block) => string = fakeTranslate): Document {
  let out = document;
  for (const block of translatableBlocks(document)) out = attachTranslation(out, block.id, language, translate(block));
  return out;
}
