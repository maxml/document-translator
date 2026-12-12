// Test support only: the properties every split must have, checked on any document.
import { translatableBlocks } from '@document-translator/document-model';
import type { Document } from '@document-translator/document-model';
import { joinSource } from './join';
import { SPACE } from './unit';
import type { Unit } from './unit';

const cp = (...codes: number[]): string[] => codes.map((c) => String.fromCodePoint(c));
const ORACLE_TERMINATORS = new Set(['.', '!', '?', ...cp(0x2026, 0x203c, 0x2047)]);
const ORACLE_CJK_TERMINATORS = new Set(cp(0x3002, 0xff01, 0xff1f));
/** Written separately from the splitter: close punctuation (Pe) or final quote (Pf), one code point. */
const isPropertyCloser = (g: string): boolean => [...g].length === 1 && (/\p{Pe}/u.test(g) || /\p{Pf}/u.test(g));
const isStraightQuote = (g: string): boolean => g === '"' || g === "'";
const oracleSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const isSpace = (g: string): boolean => SPACE.test(g);

/**
 * Independent oracle for the cut policy, for a block without protected spans: where the part that starts at `from`
 * must end. The whole rest when it fits; else the last eligible sentence end (terminator, closing punctuation, and
 * whitespace unless the terminator is a CJK one) that fits; else the last word start that fits; else any grapheme
 * boundary that fits (returned as the range [lowest, highest] of acceptable ends).
 */
export function expectedCut(text: string, from: number, maxChars: number): { sentenceOrWord: number | null; min: number; max: number } {
  const graphemes = [...oracleSegmenter.segment(text)].map((s) => ({ start: s.index, end: s.index + s.segment.length, text: s.segment }));
  const n = graphemes.length;
  let a = graphemes.findIndex((g) => g.start >= from);
  if (a < 0) a = n;
  const coreLength = (x: number, y: number): number => {
    let f = x;
    while (f < y && isSpace(graphemes[f]!.text)) f++;
    let l = y;
    while (l > f && isSpace(graphemes[l - 1]!.text)) l--;
    return f < l ? graphemes[l - 1]!.end - graphemes[f]!.start : 0;
  };
  const nonEmpty = (x: number, y: number): boolean => coreLength(x, y) > 0 || graphemes.slice(x, y).some((g) => !isSpace(g.text));
  const fits = (y: number): boolean => coreLength(a, y) <= maxChars;
  if (fits(n)) return { sentenceOrWord: n === 0 ? 0 : graphemes[n - 1]!.end, min: text.length, max: text.length };
  const endOf = (b: number): number => (b < n ? graphemes[b]!.start : text.length);
  const isTerminator = (g: string): boolean => ORACLE_TERMINATORS.has(g) || ORACLE_CJK_TERMINATORS.has(g);
  // A straight quote closes when an odd number of its kind stands between the start of its sentence and it.
  const closesStraight = (k: number): boolean => {
    const quote = graphemes[k]!.text;
    let end = k;
    while (end > 0 && (isSpace(graphemes[end - 1]!.text) || isTerminator(graphemes[end - 1]!.text) || isPropertyCloser(graphemes[end - 1]!.text))) end--;
    let start = end;
    while (start > 0) {
      const g = graphemes[start - 1]!.text;
      if (ORACLE_CJK_TERMINATORS.has(g) || (ORACLE_TERMINATORS.has(g) && start < n && isSpace(graphemes[start]!.text))) break;
      start--;
    }
    return graphemes.slice(start, end).filter((g) => g.text === quote).length % 2 === 1;
  };
  const isCloser = (k: number): boolean => {
    const g = graphemes[k]!.text;
    return isPropertyCloser(g) || (isStraightQuote(g) && closesStraight(k));
  };
  const isSentenceEnd = (b: number): boolean => {
    if (b >= n || isSpace(graphemes[b]!.text)) return false;
    let j = b - 1;
    let spaced = false;
    while (j >= a && isSpace(graphemes[j]!.text)) {
      j--;
      spaced = true;
    }
    while (j >= a && isCloser(j)) j--;
    if (j < a) return false;
    const last = graphemes[j]!.text;
    if (spaced) return ORACLE_TERMINATORS.has(last) || ORACLE_CJK_TERMINATORS.has(last);
    return ORACLE_CJK_TERMINATORS.has(last) && !isCloser(b);
  };
  const isWordStart = (b: number): boolean => b < n && b > 0 && isSpace(graphemes[b - 1]!.text) && !isSpace(graphemes[b]!.text);
  const candidates: number[] = [];
  for (let b = a + 1; b < n; b++) if (nonEmpty(a, b) && fits(b)) candidates.push(b);
  const sentence = candidates.filter(isSentenceEnd);
  if (sentence.length > 0) {
    const e = endOf(sentence[sentence.length - 1]!);
    return { sentenceOrWord: e, min: e, max: e };
  }
  const word = candidates.filter(isWordStart);
  if (word.length > 0) {
    const e = endOf(word[word.length - 1]!);
    return { sentenceOrWord: e, min: e, max: e };
  }
  const ends = candidates.map(endOf);
  return { sentenceOrWord: null, min: ends[0] ?? text.length, max: ends[ends.length - 1] ?? text.length };
}

export function checkSplit(document: Document, units: readonly Unit[], maxChars: number): string[] {
  const problems: string[] = [];
  const byBlock = new Map<string, Unit[]>();
  for (const unit of units) {
    if (unit.engineText.length > maxChars) problems.push(`unit ${unit.id} has ${unit.engineText.length} > ${maxChars}`);
    byBlock.set(unit.blockId, [...(byBlock.get(unit.blockId) ?? []), unit]);
    if (unit.assemble(unit.engineText) !== unit.text) problems.push(`unit ${unit.id} does not restore to its source`);
    if (document.block(unit.blockId)?.text.slice(unit.start, unit.end) !== unit.text) problems.push(`unit ${unit.id} offsets are wrong`);
  }
  const translatable = translatableBlocks(document);
  const expectedOrder = translatable.map((b) => b.id);
  if (JSON.stringify([...new Set(units.map((u) => u.blockId))]) !== JSON.stringify(expectedOrder)) problems.push('blocks are not in document order, or a block is missing');
  const joined = joinSource(units);
  for (const block of translatable) {
    const parts = byBlock.get(block.id) ?? [];
    if (parts.map((p) => p.text).join('') !== block.text) problems.push(`block ${block.id} does not concatenate`);
    if (joined.get(block.id) !== block.text) problems.push(`block ${block.id} does not join`);
    let at = 0;
    parts.forEach((p, i) => {
      if (p.start !== at || p.index !== i || p.count !== parts.length) problems.push(`block ${block.id} part ${i} is not contiguous`);
      if (block.protectedSpans.length === 0 && i < parts.length - 1) {
        const want = expectedCut(block.text, p.start, maxChars);
        if (want.sentenceOrWord !== null) {
          if (p.end !== want.sentenceOrWord) problems.push(`block ${block.id} part ${i} ends at ${p.end}, the boundary order wants ${want.sentenceOrWord}`);
        } else if (p.end < want.min || p.end > want.max) problems.push(`block ${block.id} part ${i} ends at ${p.end}, outside the grapheme cuts ${want.min}-${want.max}`);
      }
      at = p.end;
      for (const span of block.protectedSpans) {
        if (p.start > span.start && p.start < span.end) problems.push(`block ${block.id} is cut inside a protected span`);
      }
    });
    if (at !== block.text.length) problems.push(`block ${block.id} is not covered to the end`);
    if (block.timing) {
      let previous = block.timing.startMs;
      for (const p of parts) {
        if (!p.timing || p.timing.startMs !== previous || p.timing.endMs < p.timing.startMs) problems.push(`block ${block.id} timing is not divided in order`);
        previous = p.timing?.endMs ?? previous;
      }
      if (previous !== block.timing.endMs) problems.push(`block ${block.id} timing does not add up`);
    } else if (parts.some((p) => p.timing)) problems.push(`block ${block.id} got a timing it did not have`);
  }
  if (units.some((u) => document.block(u.blockId)?.kind === 'code')) problems.push('a code block reached a unit');
  return problems;
}
