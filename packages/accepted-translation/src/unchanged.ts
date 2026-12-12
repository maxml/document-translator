import { extractTokens } from './tokens';

/**
 * The share of a document's letters that may come back unchanged before the document is reported. Half: below it most
 * of the text was translated, and names, code words and terms that are the same in both languages explain the rest.
 */
export const UNCHANGED_SHARE = 0.5;

/** One piece of a document (a block, a PDF string) with the text that stands for it in the result. */
export interface Piece {
  readonly source: string;
  readonly result: string;
}

export interface UnchangedVerdict {
  /** True when the document came back largely in its source language. */
  readonly largelyUnchanged: boolean;
  /** The share of letters, between 0 and 1, that came back unchanged. */
  readonly share: number;
  /** The positions of the pieces that came back unchanged and hold words. */
  readonly unchanged: readonly number[];
}

const WORD = /\p{L}{2,}/gu;
/** A capital after a small letter (`GitHub`, `OpenAI`, `iPhone`): a name in any language, never a word to translate. */
const INNER_CAPITAL = /\p{Ll}\p{Lu}/u;
const CASED = /[\p{Lu}\p{Ll}]/u;

/** The words of a text as they are compared: no code, URLs, placeholders, identifiers, numbers or punctuation. */
export function wordsOf(text: string): string[] {
  return extractTokens(text.normalize('NFKC'), undefined).stripped.match(WORD) ?? [];
}

/** The words of a text that a translation is expected to change; empty for numbers, marks, code and brand words. */
export function wordsToTranslate(text: string): string[] {
  return wordsOf(text).filter((word) => !INNER_CAPITAL.test(word));
}

const comparable = (text: string): string => wordsOf(text).join(' ').toLowerCase();

/** True when two texts have the same words in the same order; case, numbers and punctuation do not matter. */
export function sameWords(a: string, b: string): boolean {
  return comparable(a) === comparable(b);
}

/** A piece that can be a single name, code word or term: one word, or words that all begin with a capital. */
function canBeOneName(words: readonly string[]): boolean {
  if (words.length === 1) return CASED.test(words[0]!) || Array.from(words[0]!).length <= 4;
  return words.every((word) => /^\p{Lu}/u.test(word));
}

/**
 * The rule for the whole document, beside the per-string rule of acceptTranslation. A short unchanged answer may be right (a
 * name, a term), so no single answer is refused for it; but a document in which at least UNCHANGED_SHARE of the letters
 * came back as they were was not translated, whatever the length of its pieces. A repeated piece weighs once. The only
 * exception is a document whose one unchanged piece can be a single name.
 */
export function judgeUnchanged(pieces: readonly Piece[]): UnchangedVerdict {
  const unchanged: number[] = [];
  const weights = new Map<string, { letters: number; same: boolean; words: readonly string[] }>();
  pieces.forEach((piece, position) => {
    const words = wordsToTranslate(piece.source);
    if (words.length === 0) return;
    const same = sameWords(piece.source, piece.result);
    if (same) unchanged.push(position);
    weights.set(`${same}:${comparable(piece.source)}`, { letters: Array.from(words.join('')).length, same, words });
  });
  const all = [...weights.values()];
  const kept = all.filter((weight) => weight.same);
  const letters = (list: typeof all): number => list.reduce((sum, weight) => sum + weight.letters, 0);
  const share = all.length === 0 ? 0 : letters(kept) / letters(all);
  const oneName = kept.length === 1 && canBeOneName(kept[0]!.words);
  return { largelyUnchanged: kept.length > 0 && share >= UNCHANGED_SHARE && !oneName, share, unchanged };
}
