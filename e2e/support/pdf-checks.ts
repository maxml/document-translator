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

/**
 * The sentences of the source that the translation still holds in the source language, once for every time it holds
 * them. The engine lays a kept sentence out again: it wraps at other places than the source and may drop the space at a
 * wrap ("95%of", "take10"), and a source sentence may itself wrap over two lines. So a sentence is compared with every
 * white space taken out of both texts, not line by line. A sentence of two words or fewer (a name, a heading number) is
 * kept on purpose by any translation and is not counted.
 */
export function untranslatedSentences(source: string, translated: string): string[] {
  const bare = (text: string): string => text.replace(/\s+/g, '');
  const haystack = bare(translated);
  const sentences = new Set(
    source
      .replace(/\s+/g, ' ')
      .split(/(?<=[.!?])\s+/)
      .map((sentence) => sentence.trim())
      .filter((sentence) => sentence.split(' ').length > 2),
  );
  const found: string[] = [];
  for (const sentence of sentences) {
    const needle = bare(sentence);
    for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + needle.length)) found.push(sentence);
  }
  return found;
}
