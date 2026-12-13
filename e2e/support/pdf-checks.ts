// Pure checks of a translated PDF's text against its source text. They hold no docker and no network, so they have their
// own spec (e2e/pdf-checks.e2e.spec.ts) that runs without a stack; the PDF scenario applies them to a real result.

/**
 * Both languages write a number in their own way: 4.5 and 4,5 are one number, and 100,000 and 100 000 are one number.
 * A group of exactly three digits after a comma or a (no-break) space is a thousands separator, a comma between other
 * digits is a decimal comma. This puts every number into one form: digits, and a point for a decimal.
 */
export function normalizeNumbers(text: string): string {
  return text
    .replace(/(?<=\d)[   ](?=\d{3}(?!\d))/g, '')
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')
    .replace(/(?<=\d),(?=\d)/g, '.');
}

/** Every number of the text, in the one form of `normalizeNumbers`, in reading order. */
export function numbersOf(text: string): string[] {
  return normalizeNumbers(text).match(/\d+(?:\.\d+)?/g) ?? [];
}

/** The e-mail addresses of the text. */
export function emailsOf(text: string): string[] {
  return text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? [];
}

/** The numbers of the source that the translation does not carry (each source number once, however often it repeats). */
export function missingNumbers(source: string, translated: string): string[] {
  const present = new Set(numbersOf(translated));
  return [...new Set(numbersOf(source))].filter((n) => !present.has(n));
}

/** The e-mail addresses of the source that the translation does not carry, compared without case. */
export function missingEmails(source: string, translated: string): string[] {
  const present = new Set(emailsOf(translated).map((e) => e.toLowerCase()));
  return [...new Set(emailsOf(source))].filter((e) => !present.has(e.toLowerCase()));
}

/** The number of Cyrillic letters in the text. */
export function cyrillicLetters(text: string): number {
  return (text.match(/[Ѐ-ӿ]/g) ?? []).length;
}

// One entry per language, holding its name in English and in Ukrainian: a language named in both counts once.
const LANGUAGE_NAMES: readonly (readonly RegExp[])[] = [
  [/\benglish\b/i, /англійськ/i],
  [/\bukrainian\b/i, /українськ/i],
  [/\bgerman\b/i, /німецьк/i],
  [/\bfrench\b/i, /французьк/i],
  [/\bspanish\b/i, /іспанськ/i],
  [/\brussian\b/i, /російськ/i],
  [/\bpolish\b/i, /польськ/i],
  [/\bitalian\b/i, /італійськ/i],
];

/** How many different languages the text names. A translation of a report names none; a list of them is the engine failing. */
export function languageNamesIn(text: string): number {
  return LANGUAGE_NAMES.filter((names) => names.some((name) => name.test(text))).length;
}

/**
 * The share of Cyrillic letters among all letters of the text, after the e-mail addresses and the given names that no
 * translation changes (a person, an institution) are taken out. A fully translated report is close to 1; a report of
 * which only a few strings were translated is far below it. 20 Cyrillic letters in a thousand would pass a count, not a share.
 */
export function cyrillicShare(text: string, unchanged: readonly string[] = []): number {
  let rest = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, ' ');
  for (const name of unchanged) rest = rest.split(name).join(' ');
  const letters = rest.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return 0;
  return letters.filter((letter) => /[Ѐ-ӿ]/.test(letter)).length / letters.length;
}

/** The sentences of the source (split at line ends) that the translation still holds word for word, in the source language. */
export function untranslatedLines(source: string, translated: string): string[] {
  const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();
  const haystack = squash(translated);
  return source
    .split('\n')
    .map(squash)
    // A line of two words or fewer (a name, a heading number) is kept on purpose by any translation.
    .filter((line) => line.split(' ').length > 2 && haystack.includes(line));
}

/** The number of letters of the text. */
function lettersOf(text: string): number {
  return (text.match(/\p{L}/gu) ?? []).length;
}

/** The text without the e-mail addresses and the names that no translation changes: the text its share is measured on. */
function withoutUnchanged(text: string, unchanged: readonly string[]): string {
  let rest = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, ' ');
  for (const name of unchanged) rest = rest.split(name).join(' ');
  return rest;
}

/**
 * The distinct strings of the source text, close to the strings the API lists when it reports strings kept: the PDF engine asks the
 * translator for a block of text (a heading, a paragraph), not for a sentence, so a paragraph of several sentences is one
 * string. A block ends at a line that ends a sentence, and at a short line without a full stop (a heading, a caption), so
 * a heading is never glued onto the paragraph below it. A string of two words or fewer (a name, a heading number) is kept
 * on purpose by any translation and is left out.
 */
function sourceStrings(source: string): string[] {
  const lines = source.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter((line) => line !== '');
  const blocks: string[] = [];
  let current = '';
  lines.forEach((line, index) => {
    current = current === '' ? line : `${current} ${line}`;
    if (/[.!?]$/.test(line) || line.split(' ').length <= 6 || index === lines.length - 1) {
      blocks.push(current);
      current = '';
    }
  });
  return [...new Set(blocks.filter((block) => block.split(' ').length > 2))];
}

/**
 * The English the translation still holds, as units that each must be held by a string the API lists as kept. A source
 * string (block of text, see `sourceStrings`) that stands whole in the result is one unit. A string that stands only in
 * part is a string of which some sentences were translated and some stayed: each of its sentences that still stands is
 * one unit. The engine lays
 * a kept text out again: it wraps at other places than the source and may drop the space at a wrap ("95%of", "take10",
 * "onaverage"), so units are compared with every white space taken out of both texts, not line by line. A unit is listed
 * once for every source string it comes from, but never more often than the result holds it on its own: an occurrence
 * that lies inside a listed occurrence of a longer unit is that unit's English and is not listed again, and every other
 * occurrence is.
 */
export function untranslatedSentences(source: string, translated: string): string[] {
  const haystack = bare(translated);
  const occurrences = (text: string): number => countIn(haystack, bare(text));
  const wanted = new Map<string, number>();
  for (const block of sourceStrings(source)) {
    const parts = occurrences(block) > 0
      ? [block]
      : block.split(/(?<=[.!?])\s+/).map((sentence) => sentence.trim()).filter((sentence) => sentence.split(' ').length > 2 && occurrences(sentence) > 0);
    for (const part of parts) wanted.set(part, (wanted.get(part) ?? 0) + 1);
  }
  // Longest first, so the count of a longer unit is final before the shorter units that lie inside it are counted.
  const listed = new Map<string, number>();
  for (const text of [...wanted.keys()].sort((a, b) => bare(b).length - bare(a).length)) {
    const inside = [...listed].reduce((sum, [other, times]) => sum + times * countIn(bare(other), bare(text)), 0);
    listed.set(text, Math.max(0, Math.min(wanted.get(text) ?? 0, occurrences(text) - inside)));
  }
  return [...wanted.keys()].flatMap((text) => Array<string>(listed.get(text) ?? 0).fill(text));
}

/** The text with every white space taken out: the engine lays a kept text out again and may drop a space at a wrap. */
function bare(text: string): string {
  return text.replace(/\s+/g, '');
}

/** How often `needle` stands in `haystack`, occurrences not overlapping. */
function countIn(haystack: string, needle: string): number {
  if (needle === '') return 0;
  let count = 0;
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + needle.length)) count += 1;
  return count;
}

/** The text without white space, and for each of its characters the position it has in the text. */
function bareWithPositions(text: string): { text: string; at: number[] } {
  const at: number[] = [];
  let out = '';
  for (let i = 0; i < text.length; i++) {
    if (/\s/.test(text[i] as string)) continue;
    out += text[i];
    at.push(i);
  }
  return { text: out, at };
}

/** For each position of the text: whether it is part of an e-mail address or of a name that no translation changes. */
function unchangedPositions(text: string, unchanged: readonly string[]): boolean[] {
  const marked = Array<boolean>(text.length).fill(false);
  const mark = (from: number, length: number): void => { for (let i = from; i < from + length; i++) marked[i] = true; };
  for (const match of text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) mark(match.index ?? 0, match[0].length);
  for (const name of unchanged) {
    if (name === '') continue;
    for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + name.length)) mark(at, name.length);
  }
  return marked;
}

/** The most characters a placeholder of a kept string (`{v1}`, a formula the engine took out) stands for in the result. */
const PLACEHOLDER_SPAN = 40;

/**
 * What a placeholder may stand for in the result: a formula, never English the product did not report. One character
 * of it is a white space, a character that is not a letter (a digit, an operator, a bracket, a sign), or a letter that
 * stands alone (a variable: no letter right before or after it), so a gap never holds a word, nor the end of one.
 */
const FORMULA_CHARACTER = String.raw`(?:\s|[^\p{L}\s]|(?<!\p{L})\p{L}(?!\p{L}))`;

/**
 * For each character of the bare result: whether it lies in an occurrence of a string the product reported as kept.
 * A reported string is matched with white space ignored (the engine lays it out again and may drop a space at a wrap),
 * wherever the result holds it, as often as the result holds it; a placeholder in it (`{v1}`) matches the formula the
 * engine wrote in its place: at most `PLACEHOLDER_SPAN` characters, each a `FORMULA_CHARACTER`. A character is covered
 * at most once, however many reported strings hold it.
 *
 * A reported string that the result does not hold whole is a string of which the translator kept some sentences and
 * translated the rest. Each whole sentence of it (three words or more, never a shorter fragment) covers the English it
 * holds, matched the same way, but only as often as the reported strings that do not stand whole hold that sentence:
 * a sentence of a listed string never excuses a further occurrence of the same English, and a sentence of a string
 * that was not listed excuses nothing. Before a listed sentence may cover anything, the occurrences that a source
 * string the product did not list could have produced are taken out: each such string accounts for as many occurrences
 * of the sentence as it holds, and the listed sentence covers only what is left over. Without the source text nothing
 * can be attributed, so no sentence covers anything (only whole listed strings do).
 */
function keptPositions(translated: string, reported: readonly string[], source: string | undefined): boolean[] {
  const result = bareWithPositions(translated);
  const bareAt = new Map<number, number>(result.at.map((original, index) => [original, index]));
  const covered = Array<boolean>(result.text.length).fill(false);
  const literal = (part: string): string => Array.from(part).map((character) => character.replace(/[.*+?^${}()|[\]\\/]/gu, '\\$&')).join(String.raw`\s*`);
  const patternOf = (text: string): RegExp | null => {
    // The engine writes a formula back around its placeholder: the signs next to a placeholder ("{v1}/" for "W = L / l")
    // are part of the hole, so only letters and digits of the reported text have to stand as reported.
    const parts = bare(text).split(/[^\p{L}\p{N}]*\{v\d+\}[^\p{L}\p{N}]*/u).filter((part) => part !== '');
    if (parts.length === 0) return null;
    const gap = String.raw`\s*${FORMULA_CHARACTER}{0,${PLACEHOLDER_SPAN}}?\s*`;
    return new RegExp(parts.map(literal).join(gap), 'gu');
  };
  const positionsOf = (match: RegExpMatchArray): number[] => {
    const out: number[] = [];
    for (let i = match.index ?? 0; i < (match.index ?? 0) + match[0].length; i++) {
      const at = bareAt.get(i);
      if (at !== undefined) out.push(at);
    }
    return out;
  };
  const standsWhole = new Set<string>();
  for (const item of new Set(reported)) {
    const pattern = patternOf(item);
    if (pattern === null) continue;
    for (const match of translated.matchAll(pattern)) {
      standsWhole.add(item);
      for (const at of positionsOf(match)) covered[at] = true;
    }
  }
  // The sentences of the listed strings that do not stand whole, each with how often those strings hold it.
  const sentences = new Map<string, { text: string; times: number }>();
  for (const item of reported) {
    if (standsWhole.has(item)) continue;
    for (const sentence of sentencesOf(item)) {
      const key = bare(sentence);
      const entry = sentences.get(key) ?? { text: sentence, times: 0 };
      entry.times += 1;
      sentences.set(key, entry);
    }
  }
  if (source === undefined) return covered;
  // The source strings no listed string stands for (as the engine asked for it, a placeholder for its formula).
  const isListed = (block: string): boolean =>
    reported.some((item) => {
      const pattern = patternOf(item);
      if (pattern === null) return false;
      return [...block.matchAll(pattern)].some((match) => bare(match[0]) === bare(block));
    });
  const unlisted = sourceStrings(source).filter((block) => !isListed(block));
  const sourceBare = bare(source);
  for (const { text, times } of sentences.values()) {
    const pattern = patternOf(text);
    if (pattern === null) continue;
    // Occurrences an unlisted source string could have produced: every time it holds the sentence, as often as the
    // source holds that string. They are English nobody reported, so they are attributed first.
    const unlistedTimes = unlisted.reduce(
      (sum, block) => sum + [...block.matchAll(pattern)].length * Math.max(1, countIn(sourceBare, bare(block))),
      0,
    );
    // An occurrence a whole listed string already covers is that string's English, not one more of this sentence.
    const free = [...translated.matchAll(pattern)].map(positionsOf).filter((positions) => !positions.every((at) => covered[at]));
    const left = Math.min(times, Math.max(0, free.length - unlistedTimes));
    for (const positions of free.slice(0, left)) {
      for (const at of positions) covered[at] = true;
    }
  }
  return covered;
}

/**
 * The whole sentences of a reported string, as the product stored it: a sentence ends at a full stop, a question or an
 * exclamation mark followed by a capital (the stored text may have lost the space after it at a wrap, "n.In 95%").
 * A piece of two words or fewer is not a sentence here.
 */
function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s*(?=\p{Lu})/u)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.split(/\s+/).length > 2);
}

/**
 * The English letters of the result that the product's report excuses: the Latin letters that lie in an occurrence of a
 * string the API listed as kept (`kept_strings`), outside the e-mail addresses and the unchanged names. English that no
 * reported string holds is not excused, however many strings the product says it kept. A sentence of a listed string
 * that stands only in part is excused only when the source text is given (see `keptPositions`).
 */
export function excusedEnglishLetters(translated: string, reported: readonly string[], unchanged: readonly string[] = [], source?: string): number {
  const result = bareWithPositions(translated);
  const covered = keptPositions(translated, reported, source);
  const skip = unchangedPositions(translated, unchanged);
  let letters = 0;
  for (let i = 0; i < result.text.length; i++) {
    if (covered[i] && !skip[result.at[i] as number] && /[A-Za-z]/.test(result.text[i] as string)) letters += 1;
  }
  return letters;
}

/**
 * The Cyrillic share of a result plus the share of letters that the reported kept strings excuse, both measured on the
 * same letters. A result that is only partly translated stays below the bound unless the API listed every string that
 * stayed in English.
 */
export function shareWithAllowance(translated: string, reported: readonly string[], unchanged: readonly string[] = [], source?: string): number {
  const all = lettersOf(withoutUnchanged(translated, unchanged));
  return cyrillicShare(translated, unchanged) + (all === 0 ? 0 : excusedEnglishLetters(translated, reported, unchanged, source) / all);
}

/**
 * The English units that stayed in the result (see `untranslatedSentences`) of which some occurrence is not held by a
 * string the API listed as kept: English the product left without saying so.
 */
export function unreportedStayed(source: string, translated: string, reported: readonly string[]): string[] {
  const result = bareWithPositions(translated).text;
  const covered = keptPositions(translated, reported, source);
  return [...new Set(untranslatedSentences(source, translated))].filter((unit) => {
    const needle = bare(unit);
    for (let at = result.indexOf(needle); at >= 0; at = result.indexOf(needle, at + needle.length)) {
      for (let i = at; i < at + needle.length; i++) if (!covered[i]) return true;
    }
    return false;
  });
}

/** Whether every English unit that stayed in the result is held by a string the API listed as kept. */
export function keptCoversStayed(source: string, translated: string, reported: readonly string[]): boolean {
  return unreportedStayed(source, translated, reported).length === 0;
}
