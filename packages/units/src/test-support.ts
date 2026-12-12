// Test support only: seeded generators of documents and a helper that builds a block with protected spans.
// Not exported from the package index.
import { createDocument, deriveBlockId } from '@document-translator/document-model';
import type { BlockInput, Document, ProtectedSpan } from '@document-translator/document-model';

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

const WORDS = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'data', 'unit', 'model', 'text', 'a', 'of', '2024', '3.14', '1000'];
const HAN = [0x6587, 0x5b57, 0x7ffb, 0x8bd1, 0x5355, 0x5143, 0x6a21, 0x578b].map((c) => String.fromCodePoint(c));
const CYR = [0x43f, 0x440, 0x438, 0x432, 0x456, 0x442].map((c) => String.fromCodePoint(c));

/** Every code point of General_Category Pe (close punctuation) or Pf (final quote), found by scanning all of Unicode. */
export const PROPERTY_CLOSERS: string[] = (() => {
  const found: string[] = [];
  for (let c = 0; c <= 0x10ffff; c++) {
    if (c >= 0xd800 && c <= 0xdfff) continue;
    const ch = String.fromCodePoint(c);
    if (/\p{Pe}/u.test(ch) || /\p{Pf}/u.test(ch)) found.push(ch);
  }
  return found;
})();

export type Flavour = 'plain' | 'sentences' | 'unpunctuated' | 'nospace' | 'cyrillic' | 'messy' | 'cjkclosers';

export function randomText(rand: () => number, length: number, flavour: Flavour): string {
  const int = (n: number): number => Math.floor(rand() * n);
  let out = '';
  while (out.length < length) {
    switch (flavour) {
      case 'nospace':
        out += HAN[int(HAN.length)]!;
        if (rand() < 0.02) out += String.fromCodePoint(0x3002);
        break;
      case 'sentences': {
        const n = 1 + int(12);
        const words = Array.from({ length: n }, () => WORDS[int(WORDS.length)]!).join(' ');
        out += `${words}${['.', '!', '?'][int(3)]!} `;
        break;
      }
      case 'cjkclosers': {
        const quoted = rand() < 0.3;
        if (quoted) out += '"';
        out += HAN[int(HAN.length)]!.repeat(1 + int(30));
        if (rand() < 0.4) {
          out += String.fromCodePoint([0x3002, 0xff01, 0xff1f][int(3)]!);
          if (quoted) out += '"';
          // Closers drawn from the whole Pe/Pf set, none to several of them.
          for (let k = int(3); k > 0; k--) out += PROPERTY_CLOSERS[int(PROPERTY_CLOSERS.length)]!;
          if (rand() < 0.3) out += ' ';
        } else if (quoted) out += '"';
        break;
      }
      case 'cyrillic':
        out += Array.from({ length: 1 + int(8) }, () => CYR[int(CYR.length)]!).join('') + (rand() < 0.15 ? '. ' : ' ');
        break;
      case 'messy': {
        const bits = ['  ', '\n', ' ', 'x', '.', '. ', '"', '1 000', '9', String.fromCodePoint(0x1f600), 'e' + String.fromCodePoint(0x301), String.fromCodePoint(0xa0), '`', '(a)', '?! '];
        out += bits[int(bits.length)]!;
        break;
      }
      case 'unpunctuated':
        out += `${WORDS[int(WORDS.length)]!} `;
        break;
      default:
        out += `${WORDS[int(WORDS.length)]!} `;
    }
  }
  return out.slice(0, length);
}

/** A block whose text is `parts`, where each part is plain text or `{ code }` (a protected span). */
export function blockWith(path: string, kind: string, parts: ReadonlyArray<string | { code: string }>, extra: Partial<BlockInput> = {}): BlockInput {
  let text = '';
  const spans: ProtectedSpan[] = [];
  for (const part of parts) {
    if (typeof part === 'string') text += part;
    else {
      spans.push({ start: text.length, end: text.length + part.code.length });
      text += part.code;
    }
  }
  return { id: deriveBlockId(path, text), kind, text, locator: { path }, protectedSpans: spans, ...extra };
}

export function documentOf(blocks: readonly BlockInput[]): Document {
  return createDocument({ meta: { format: 'test' }, blocks });
}

const KINDS = ['heading', 'paragraph', 'list_item', 'table_cell', 'code', 'caption_segment', 'other'];
const FLAVOURS: Flavour[] = ['plain', 'sentences', 'unpunctuated', 'nospace', 'cyrillic', 'messy', 'cjkclosers'];

/** A generated document: all block kinds, blocks far over the limit, blocks with no punctuation, scripts without spaces, timed captions, protected spans. */
export function generateDocument(seed: number): Document {
  const rand = rng(seed);
  const int = (n: number): number => Math.floor(rand() * n);
  const count = 1 + int(8);
  const blocks: BlockInput[] = [];
  let clock = 0;
  for (let i = 0; i < count; i++) {
    const kind = KINDS[int(KINDS.length)]!;
    const flavour = FLAVOURS[int(FLAVOURS.length)]!;
    const length = [0, 1, 5, 40, 149, 150, 151, 300, 900, 2500][int(10)]!;
    const text = randomText(rand, length, flavour);
    const spans: ProtectedSpan[] = [];
    let cursor = 0;
    while (text.length > 6 && cursor < text.length - 3 && rand() < 0.5) {
      const start = cursor + int(Math.min(40, text.length - cursor - 2));
      const end = Math.min(text.length, start + 1 + int(30));
      if (start >= end) break;
      spans.push({ start, end });
      cursor = end;
    }
    const block: BlockInput = { id: deriveBlockId(String(i), text), kind, text, locator: { i }, protectedSpans: spans };
    if (kind === 'caption_segment' || rand() < 0.2) {
      clock += int(500);
      block.timing = { startMs: clock, endMs: clock + int(8000) };
    }
    blocks.push(block);
  }
  return createDocument({ meta: { format: 'generated', adapter: { seed } }, blocks });
}
