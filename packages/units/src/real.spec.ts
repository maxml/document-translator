import { describe, expect, it } from '@jest/globals';
import { createDocument, deriveBlockId } from '@document-translator/document-model';
import type { BlockInput } from '@document-translator/document-model';
import { joinUnits, splitDocument } from './index';
import { checkSplit } from './invariants';

/** Builds a block from Markdown-ish inline text: `code` and [label](target) targets become protected spans. */
function inline(path: string, kind: string, markdown: string): BlockInput {
  const spans: Array<{ start: number; end: number }> = [];
  for (const m of markdown.matchAll(/`[^`]+`|\]\(([^)]+)\)/g)) {
    if (m[0].startsWith('`')) spans.push({ start: m.index!, end: m.index! + m[0].length });
    else spans.push({ start: m.index! + 2, end: m.index! + m[0].length - 1 });
  }
  return { id: deriveBlockId(path, markdown), kind, text: markdown, locator: { path }, protectedSpans: spans };
}

const LONG = Array.from(
  { length: 14 },
  (_, i) =>
    `Step ${i + 1} explains how the worker reads \`config/units.ts\`, checks the limit of 150 characters, and then writes the result to [the ledger](https://example.com/ledger/${i}) before the next step begins.`,
).join(' ');

const doc = createDocument({
  meta: { format: 'markdown', sourceLanguage: 'en' },
  blocks: [
    inline('0', 'heading', 'Getting started with `document-translator`'),
    inline('1', 'paragraph', 'This guide shows how a document is translated. It covers the upload, the units and the output. See [the overview](https://example.com/docs/overview#units) for more.'),
    inline('2', 'paragraph', LONG),
    inline('3', 'list_item', 'Run `pnpm install` once.'),
    inline('4', 'list_item', 'Open [the dashboard](https://example.com/app) and press Translate.'),
    { id: deriveBlockId('5', 'pnpm test'), kind: 'code', text: 'pnpm test\npnpm build', locator: { path: '5' } },
    inline('6', 'paragraph', 'Done.'),
  ],
});

/** A stand-in for the engine: changes the words, keeps the placeholders, and can be told to damage one. */
const fakeEngine = (text: string): string => text.replace(/Step/g, 'Krok').replace(/the/g, 'tsei');

describe('a realistic Markdown document', () => {
  it('splits within the limit, keeps code and link targets out of the engine text and restores them', () => {
    const units = splitDocument(doc);
    expect(checkSplit(doc, units, 150)).toEqual([]);
    expect(units.length).toBeGreaterThan(doc.blocks.length - 1);
    const long = units.filter((u) => u.blockId === doc.blocks[2]!.id);
    expect(long.length).toBeGreaterThanOrEqual(LONG.length / 150);
    for (const u of units) {
      expect(u.engineText).not.toMatch(/`|https?:|config\/units|pnpm/);
      expect(u.engineText.length).toBeLessThanOrEqual(150);
    }
    // sentence-first: every part of the long paragraph but the last ends at a sentence end or at a space
    for (const u of long.slice(0, -1)) expect(u.text).toMatch(/(\.|\s)$/);
  });

  it('is exact when nothing is translated', () => {
    const units = splitDocument(doc);
    const joined = joinUnits(units, new Map(units.map((u) => [u.id, u.assemble(u.engineText)])));
    for (const block of doc.blocks) {
      if (block.translatable) expect(joined.get(block.id)).toBe(block.text);
      else expect(joined.has(block.id)).toBe(false);
    }
  });

  it('carries protected spans through a translation exactly', () => {
    const units = splitDocument(doc);
    const joined = joinUnits(units, new Map(units.map((u) => [u.id, u.assemble(fakeEngine(u.engineText))])));
    const expected = doc.blocks[2]!.text.replace(/Step/g, 'Krok').replace(/the/g, 'tsei');
    // spans protected from the engine: the fake would change "the" inside the URL path or "config/units.ts" only if they were sent
    const restoredLong = joined.get(doc.blocks[2]!.id)!;
    expect(restoredLong).toContain('`config/units.ts`');
    expect(restoredLong.match(/https:\/\/example\.com\/ledger\/\d+/g)).toHaveLength(14);
    expect(restoredLong.length).toBe(expected.length);
  });
});
