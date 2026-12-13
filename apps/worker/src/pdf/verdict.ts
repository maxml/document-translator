import { judgeUnchanged, sameWords, wordsOf, wordsToTranslate } from '@document-translator/accepted-translation';
import type { RegisteredRun } from './registry';

/** The engine never sends a string shorter than this to its translator (its `min_text_length`, default 5). */
const ENGINE_MIN_LENGTH = 5;
/**
 * A line is the bridge's when this share of its word pairs is in an answer: a hyphen at a line end or a formula breaks
 * some pairs. Low is safe here: a translated answer holds no word pairs of the source but its names, and a run with a
 * refused answer (the source text itself) is counted already.
 */
const LINE_SHARE = 0.5;

/**
 * `count` and `total` count the same thing, parts of the document with one outcome: a string the engine asked for is one
 * part, a paragraph that never reached the bridge is one, and a string of which some sentences were translated and some
 * kept is two, one of them kept. So count <= total, and they are equal exactly when nothing was translated.
 * `kept` is the source text of each kept part that has one (a string as the engine asked for it, a paragraph as its lines
 * stand in the output); `count` is taken from it: `kept.length`, plus one for a part with no text to show (a run nobody
 * measured, or a document with nothing the engine would ask for). The count and the list cannot diverge.
 */
export type PdfVerdict =
  | { result: false; reason: string }
  | { result: true; lowConfidence: boolean; count: number; total: number; answered: number; kept: string[] };

/** Adjacent word pairs; a single word is its own entry. */
function pairsOf(words: readonly string[]): string[] {
  return words.length === 1 ? [words[0]!] : words.slice(1).map((word, at) => `${words[at]} ${word}`);
}

/**
 * The paragraphs of the source that stand in the output and in no answer of the bridge, each as the text of its lines
 * that do. `kept` is what the supervisor measured in the two files, lines by paragraph; nothing a translator command does
 * or fails to do can hide a line from it.
 */
export function paragraphsNotFromBridge(kept: ReadonlyArray<readonly string[]>, answers: Iterable<string>): string[] {
  const known = new Set<string>();
  for (const answer of answers) {
    const words = wordsOf(answer.toLowerCase());
    for (const word of words) known.add(word);
    for (const pair of pairsOf(words)) known.add(pair);
  }
  const missed = (line: string): boolean => {
    if (Array.from(line.trim()).length < ENGINE_MIN_LENGTH) return false;
    const pairs = pairsOf(wordsOf(line.toLowerCase()));
    return pairs.length > 0 && pairs.filter((pair) => known.has(pair)).length < LINE_SHARE * pairs.length;
  };
  return kept.map((lines) => lines.filter(missed).join('\n')).filter((text) => text !== '');
}

/**
 * What a finished run may be called. Text that stands in the output as in the source and did not go through the bridge
 * is always counted, so such a run is never a clean success; a run whose bridge was asked for nothing although the
 * document has text is no result at all. A run the supervisor did not measure (`kept` null) is not vouched for.
 */
export function judgePdfRun(
  run: Pick<RegisteredRun, 'asked' | 'retained' | 'sent'>,
  kept: ReadonlyArray<readonly string[]> | null | undefined,
  lowConfidenceShare: number,
): PdfVerdict {
  const missed = paragraphsNotFromBridge(kept ?? [], run.sent.values());
  if (run.asked.size === 0) {
    if (kept == null || missed.length > 0) return { result: false, reason: 'the engine asked the bridge for no string of a document with text' };
    // Nothing asked and nothing to ask (numbers, marks): not a translation either, so the document itself is the one part.
    return { result: true, lowConfidence: true, count: 1, total: 1, answered: 0, kept: [] };
  }
  // A string whose answer was not seen leaving the bridge is taken as the bridge reported it: refused, or translated.
  const strings = [...new Set([...run.asked, ...run.sent.keys()])].map((source) => ({
    source, result: run.sent.get(source) ?? (run.retained.has(source) ? source : ''),
  }));
  const { largelyUnchanged } = judgeUnchanged([...strings, ...missed.map((text) => ({ source: text, result: text }))]);

  // Parts that never went through the bridge; a run nobody measured has at least one it cannot speak for.
  const unnamed = kept == null ? 1 : 0;
  const unasked = missed.length + unnamed;
  let total = unasked;
  let translated = false;
  // The kept strings, in the order the engine asked for them, then the paragraphs that never reached the bridge.
  let keptTexts: string[] = [];
  const parts: string[] = [];
  for (const { source, result } of strings) {
    const refused = run.retained.has(source);
    if (!refused && wordsToTranslate(source).length === 0) continue; // numbers, marks, code: right as they are
    const unchanged = sameWords(source, result);
    total += refused && !unchanged ? 2 : 1;
    parts.push(source);
    if (refused || (largelyUnchanged && unchanged)) keptTexts.push(source);
    if (!unchanged) translated = true;
  }
  keptTexts.push(...missed);
  if (total === 0) total = strings.length;
  // Nothing translated: every part is kept (no string then has a translated rest, so the parts are the strings).
  if (keptTexts.length + unnamed > 0 && !translated) keptTexts = [...parts, ...missed];
  const count = keptTexts.length + unnamed;
  return {
    result: true,
    lowConfidence: kept == null || largelyUnchanged || count / total > lowConfidenceShare,
    count, total, answered: total - unasked, kept: keptTexts,
  };
}
