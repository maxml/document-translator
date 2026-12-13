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
 * The distinct strings of the source text, the unit the API counts when it reports strings kept: the PDF engine asks the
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
 * The English the translation still holds, as units the API's count of kept strings can stand for. A source string
 * (block of text, see `sourceStrings`) that stands whole in the result is one unit. A string that stands only in part is
 * a string the translator answered with some sentences translated and some kept: each of its sentences that still
 * stands is one unit, so a string with three kept sentences needs three kept strings reported, not one. The engine lays
 * a kept text out again: it wraps at other places than the source and may drop the space at a wrap ("95%of", "take10",
 * "onaverage"), so units are compared with every white space taken out of both texts, not line by line. A unit is listed
 * once for every source string it comes from, but never more often than the result holds it, and a unit that only lies
 * inside another unit is not listed again.
 */
export function untranslatedSentences(source: string, translated: string): string[] {
  const bare = (text: string): string => text.replace(/\s+/g, '');
  const haystack = bare(translated);
  const occurrences = (text: string): number => {
    const needle = bare(text);
    let count = 0;
    for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + needle.length)) count += 1;
    return count;
  };
  const wanted = new Map<string, number>();
  for (const block of sourceStrings(source)) {
    const parts = occurrences(block) > 0
      ? [block]
      : block.split(/(?<=[.!?])\s+/).map((sentence) => sentence.trim()).filter((sentence) => sentence.split(' ').length > 2 && occurrences(sentence) > 0);
    for (const part of parts) wanted.set(part, (wanted.get(part) ?? 0) + 1);
  }
  const texts = [...wanted.keys()].filter((text) => ![...wanted.keys()].some((other) => other !== text && bare(other).includes(bare(text))));
  return texts.flatMap((text) => Array<string>(Math.min(wanted.get(text) ?? 0, occurrences(text))).fill(text));
}

/**
 * The most English letters the API's report can excuse: the letters of at most `kept` of the strings that stayed (the API
 * says how many strings it kept, not which, so the largest ones are taken, the most it could have meant), and never more
 * than the Latin letters the result actually holds. English beyond what the product reported is not excused.
 */
export function excusedEnglishLetters(source: string, translated: string, kept: number, unchanged: readonly string[] = []): number {
  const letters = untranslatedSentences(source, translated)
    .map((block) => lettersOf(block))
    .sort((a, b) => b - a)
    .slice(0, Math.max(0, kept))
    .reduce((sum, count) => sum + count, 0);
  return Math.min(letters, (withoutUnchanged(translated, unchanged).match(/[A-Za-z]/g) ?? []).length);
}

/**
 * The Cyrillic share of a result plus the share of letters that the API's report of kept strings excuses, both measured
 * on the same letters. A result that is only partly translated stays below the bound even when the API reports a string
 * or two as kept.
 */
export function shareWithAllowance(source: string, translated: string, kept: number, unchanged: readonly string[] = []): number {
  const all = lettersOf(withoutUnchanged(translated, unchanged));
  return cyrillicShare(translated, unchanged) + (all === 0 ? 0 : excusedEnglishLetters(source, translated, kept, unchanged) / all);
}

/** Whether the number of strings the API reports as kept is at least the number of distinct source strings that stayed. */
export function keptCoversStayed(source: string, translated: string, kept: number): boolean {
  return kept >= untranslatedSentences(source, translated).length;
}
