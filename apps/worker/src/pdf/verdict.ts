import { judgeUnchanged, wordsOf } from '@document-translator/accepted-translation';
import type { RegisteredRun } from './registry';

/** The engine never sends a string shorter than this to its translator (its `min_text_length`, default 5). */
const ENGINE_MIN_LENGTH = 5;
/**
 * A line is the bridge's when this share of its word pairs is in an answer: a hyphen at a line end or a formula breaks
 * some pairs. Low is safe here: a translated answer holds no word pairs of the source but its names, and a run with a
 * refused answer (the source text itself) is counted already.
 */
const LINE_SHARE = 0.5;

export type PdfVerdict =
  | { result: false; reason: string }
  | { result: true; lowConfidence: boolean; count: number };

/** Adjacent word pairs; a single word is its own entry. */
function pairsOf(words: readonly string[]): string[] {
  return words.length === 1 ? [words[0]!] : words.slice(1).map((word, at) => `${words[at]} ${word}`);
}

/**
 * The lines of the source that stand in the output and in no answer of the bridge. `keptLines` is what the supervisor
 * measured in the two files; nothing a translator command does or fails to do can hide a line from it.
 */
export function linesNotFromBridge(keptLines: readonly string[], answers: Iterable<string>): string[] {
  const known = new Set<string>();
  for (const answer of answers) {
    const words = wordsOf(answer.toLowerCase());
    for (const word of words) known.add(word);
    for (const pair of pairsOf(words)) known.add(pair);
  }
  return keptLines.filter((line) => {
    if (Array.from(line.trim()).length < ENGINE_MIN_LENGTH) return false;
    const pairs = pairsOf(wordsOf(line.toLowerCase()));
    return pairs.length > 0 && pairs.filter((pair) => known.has(pair)).length < LINE_SHARE * pairs.length;
  });
}

/**
 * What a finished run may be called. Text that stands in the output as in the source and did not go through the bridge
 * is always counted, so such a run is never a clean success; a run whose bridge was asked for nothing although the
 * document has text is no result at all. A run the supervisor did not measure (`keptLines` null) is not vouched for.
 */
export function judgePdfRun(run: Pick<RegisteredRun, 'asked' | 'retained' | 'answers'>, keptLines: readonly string[] | null | undefined, lowConfidenceShare: number): PdfVerdict {
  const missed = linesNotFromBridge(keptLines ?? [], run.answers.values());
  if (run.asked.size === 0 && (keptLines == null || missed.length > 0)) {
    return { result: false, reason: 'the engine asked the bridge for no string of a document with text' };
  }
  const pieces = [
    ...[...run.answers].map(([source, result]) => ({ source, result })),
    ...missed.map((line) => ({ source: line, result: line })),
  ];
  const document = judgeUnchanged(pieces);
  const kept = new Set(run.retained);
  if (document.largelyUnchanged) for (const position of document.unchanged) if (position < run.answers.size) kept.add(pieces[position]!.source);
  const count = kept.size + missed.length;
  // Nothing asked and nothing to ask (numbers, marks): not a translation either, so the document itself is counted.
  if (run.asked.size === 0) return { result: true, lowConfidence: true, count: 1 };
  const share = count / (run.asked.size + missed.length);
  // Not measured: at least the document itself is counted, because the page and MCP tell the person by the count.
  if (keptLines == null) return { result: true, lowConfidence: true, count: Math.max(count, 1) };
  return { result: true, lowConfidence: document.largelyUnchanged || share > lowConfidenceShare, count };
}
