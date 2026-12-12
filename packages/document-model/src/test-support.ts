// Test support only: a seeded document generator and a tiny Markdown reader/writer that proves the structure
// carries a Markdown document without loss. Not exported from the package index.
import { BLOCK_KINDS, createDocument } from './document';
import type { BlockInput, Document, ProtectedSpan } from './document';
import { deriveBlockId } from './block-id';
import type { JsonValue } from './json';

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ALPHABET = ['a', 'b', 'Z', ' ', '\n', '`', '[', ']', '(', ')', '#', String.fromCodePoint(0x436), String.fromCodePoint(0x1f600), '"', '\\', '0'];

export function generateDocument(seed: number, opts: { timed?: boolean; translated?: boolean } = {}): Document {
  const rand = rng(seed);
  const int = (n: number): number => Math.floor(rand() * n);
  const str = (max: number): string => Array.from({ length: int(max) }, () => ALPHABET[int(ALPHABET.length)]).join('');
  const count = 1 + int(12);
  let clock = 0;
  const blocks: BlockInput[] = [];
  for (let i = 0; i < count; i++) {
    const kind = BLOCK_KINDS[int(BLOCK_KINDS.length)] as string;
    const text = str(30);
    const block: BlockInput = {
      id: deriveBlockId(String(i), text),
      kind,
      text,
      locator: { line: i, nested: [i, { s: str(5) }], flag: rand() > 0.5, none: null } as JsonValue,
    };
    if (opts.timed && rand() > 0.3) {
      clock += int(500);
      block.timing = { startMs: clock, endMs: clock + int(2000) };
    }
    if (text.length > 2 && rand() > 0.5) {
      const spans: ProtectedSpan[] = [{ start: 0, end: 1 }, { start: 1, end: text.length }];
      block.protectedSpans = spans.slice(0, 1 + int(2));
    }
    if (opts.translated && kind !== 'code') {
      block.translations = rand() > 0.5 ? { uk: str(20), de: str(20) } : { uk: str(8) };
    }
    blocks.push(block);
  }
  return createDocument({
    meta: { format: 'generated', sourceLanguage: rand() > 0.5 ? 'en' : undefined, adapter: { seed } },
    blocks,
  });
}

/** A Markdown reader that keeps the lines it does not translate in locators, so writing back loses nothing. */
export interface MarkdownLocator {
  /** first and last line index (inclusive) in the source */
  from: number;
  to: number;
  /** text before the translatable text on its first line (a heading marker, a list bullet) */
  prefix: string;
}

const SPAN = /`[^`\n]+`|\]\([^)\n]*\)/g;

export function readMarkdown(source: string): Document {
  const lines = source.split('\n');
  const blocks: BlockInput[] = [];
  let i = 0;
  const push = (kind: string, from: number, to: number, prefix: string, text: string): void => {
    const spans: ProtectedSpan[] = [];
    if (kind !== 'code') for (const m of text.matchAll(SPAN)) spans.push({ start: m.index!, end: m.index! + m[0].length });
    const locator: MarkdownLocator = { from, to, prefix };
    blocks.push({
      id: deriveBlockId(String(blocks.length), text),
      kind,
      text,
      locator: locator as unknown as JsonValue,
      protectedSpans: spans,
    });
  };
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === '') {
      i++;
      continue;
    }
    const fence = /^```/.test(line);
    if (fence) {
      let j = i + 1;
      while (j < lines.length && !/^```/.test(lines[j]!)) j++;
      push('code', i, Math.min(j, lines.length - 1), '', lines.slice(i, j + 1).join('\n'));
      i = j + 1;
      continue;
    }
    const heading = /^(#{1,6} )(.*)$/.exec(line);
    if (heading) {
      push('heading', i, i, heading[1]!, heading[2]!);
      i++;
      continue;
    }
    const item = /^(\s*(?:[-*]|\d+\.) )(.*)$/.exec(line);
    if (item) {
      push('list_item', i, i, item[1]!, item[2]!);
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < lines.length && lines[j + 1]!.trim() !== '' && !/^(#{1,6} |```|\s*(?:[-*]|\d+\.) )/.test(lines[j + 1]!)) j++;
    push('paragraph', i, j, '', lines.slice(i, j + 1).join('\n'));
    i = j + 1;
  }
  return createDocument({ meta: { format: 'markdown', adapter: { lineCount: lines.length } }, blocks });
}

/** Writes the document back; `language` picks the translation, falling back to the source text. Lines outside any block are copied from `source`. */
export function writeMarkdown(source: string, document: Document, language?: string): string {
  const lines = source.split('\n');
  const out: string[] = [];
  let next = 0;
  for (const block of document.blocks) {
    const loc = block.locator as unknown as MarkdownLocator;
    for (; next < loc.from; next++) out.push(lines[next]!);
    const text = (language !== undefined ? block.translations[language] : undefined) ?? block.text;
    out.push(...(loc.prefix + text).split('\n'));
    next = loc.to + 1;
  }
  for (; next < lines.length; next++) out.push(lines[next]!);
  return out.join('\n');
}
