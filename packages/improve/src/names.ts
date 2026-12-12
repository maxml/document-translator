const CAPITALISED = /\p{Lu}[\p{L}\p{M}'’-]+/gu;
const squash = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();

/** A word starts a sentence when only whitespace or a mark that opens a block or ends a sentence precedes it. */
const AFTER_STOP = /(?:^|[.!?…]["')\]”’»]*\s+|\n\s*)[#>*\-+\d.)\s"'“‘«„(\[_]*$/u;
// After a colon or a semicolon only a marker may come before the word: a quote there opens a quoted name, not a sentence.
const AFTER_COLON = /[:;]["')\]”’»]*\s+[#>*\-+\d.)\s_]*$/u;
function startsSentence(text: string, index: number): boolean {
  const before = text.slice(0, index);
  return AFTER_STOP.test(before) || AFTER_COLON.test(before);
}

/**
 * The names of a sentence that an edit must keep: the capitalised words of the source that the machine translation
 * carried over unchanged, so the engine treated them as names. The automatic check compares numbers, identifiers and
 * markup and has no notion of a name; without this a model could swap "Alice" for "Carol" and pass it. When the
 * machine translation is the source copied back, every word is "carried over", so a word that only starts a sentence
 * is left out (it is an ordinary word that happens to be capitalised) and a capitalised word inside the sentence stays.
 */
export function namesToKeep(sourceText: string, candidate: string): string[] {
  const copied = squash(sourceText) === squash(candidate);
  const names = new Set<string>();
  for (const match of sourceText.matchAll(CAPITALISED)) {
    const word = match[0];
    if (copied && startsSentence(sourceText, match.index ?? 0)) continue;
    if (hasWord(candidate, word)) names.add(word);
  }
  return [...names];
}

function hasWord(text: string, word: string): boolean {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{M}])${escaped}(?![\\p{L}\\p{M}])`, 'u').test(text);
}

/** The names of `names` that the edit lost or changed. */
export function lostNames(names: readonly string[], edit: string): string[] {
  return names.filter((name) => !hasWord(edit, name));
}
