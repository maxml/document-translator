import type { Block, Document } from '@document-translator/document-model';
import { FormatError } from '../../errors';
import type { MarkdownLocator, MarkdownMeta } from './parse';

function isMeta(value: unknown, blocks: number): value is MarkdownMeta {
  const meta = value as MarkdownMeta | undefined;
  return (
    typeof meta === 'object' &&
    meta !== null &&
    typeof meta.bom === 'string' &&
    Array.isArray(meta.gaps) &&
    meta.gaps.length === blocks + 1 &&
    meta.gaps.every((gap) => typeof gap === 'string')
  );
}

function isLocator(value: unknown): value is MarkdownLocator {
  const locator = value as MarkdownLocator | undefined;
  return (
    typeof locator === 'object' &&
    locator !== null &&
    typeof locator.lead === 'string' &&
    typeof locator.trail === 'string' &&
    Array.isArray(locator.prefixes) &&
    typeof locator.fallback === 'string'
  );
}

/** The text a block is written with: the translation made safe for the place it goes to, or the source text. */
function bodyOf(block: Block, locator: MarkdownLocator, language: string | undefined): string {
  const translation = language !== undefined && block.translatable ? block.translations[language] : undefined;
  let text = translation === undefined ? block.text : translation.trim();
  if (translation !== undefined && text === '') text = block.text;
  if (block.kind === 'code') return text;
  if (translation !== undefined) {
    if (locator.oneLine) text = text.replace(/\s*\r?\n\s*/g, ' ');
    if (locator.cell) text = text.replace(/(\\.)|\|/g, (match, escaped: string | undefined) => (escaped ? match : '\\|'));
  }
  const lines = text.split('\n');
  let out = lines[0]!;
  for (let k = 1; k < lines.length; k++) {
    const prefix = locator.prefixes[k - 1] ?? locator.fallback;
    out += `\n${prefix}${lines[k]}`;
  }
  return out;
}

/** Writes a document read by the Markdown adapter back to a Markdown file. Only translatable text changes; every other byte comes from the stored gaps and block margins. */
export function writeMarkdown(document: Document, language: string | undefined): Uint8Array {
  const meta = document.meta.adapter;
  if (document.meta.format !== 'markdown' || !isMeta(meta, document.blocks.length)) {
    throw new FormatError('invalid_format_document', 'It is not a Markdown document.');
  }
  const parts: string[] = [meta.bom];
  document.blocks.forEach((block, index) => {
    const locator = block.locator;
    if (!isLocator(locator)) throw new FormatError('invalid_format_document', `Block ${index} has no Markdown locator.`);
    parts.push(meta.gaps[index]!, locator.lead, bodyOf(block, locator, language), locator.trail);
  });
  parts.push(meta.gaps[document.blocks.length]!);
  return new TextEncoder().encode(parts.join(''));
}
