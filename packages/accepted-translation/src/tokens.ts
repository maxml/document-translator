/**
 * Extraction and comparison of the protected tokens of a text: code spans, URLs, placeholders and tags,
 * identifiers, numbers, unit symbols, Markdown structure markers. The same extraction runs on Latin and
 * Cyrillic text. Numbers are compared by value under the convention of each side's language, from one table.
 */

export const TOKEN_CLASSES = ['numbers', 'units', 'identifiers', 'urls', 'code', 'placeholders', 'markdown'] as const;
export type TokenClass = (typeof TOKEN_CLASSES)[number];

/** The decimal sign and the thousands separators one language writes. No character is read both ways. */
export interface NumberConvention {
  readonly decimal: string;
  readonly thousands: readonly string[];
}

/** The one table of number conventions: the languages the engine image ships (DT-028). */
export const NUMBER_CONVENTIONS: Readonly<Record<string, NumberConvention>> = Object.freeze({
  en: { decimal: '.', thousands: [','] },
  uk: { decimal: ',', thousands: [' ', ' ', ' '] },
  de: { decimal: ',', thousands: ['.'] },
});

/** The primary subtag of a language code in lower case: `en-US` is `en`. */
export function primaryLanguage(language: string | undefined): string | undefined {
  if (typeof language !== 'string') return undefined;
  const primary = language.trim().toLowerCase().split(/[-_]/)[0];
  return primary === '' ? undefined : primary;
}

export function conventionOf(language: string | undefined): NumberConvention | undefined {
  const primary = primaryLanguage(language);
  return primary !== undefined && Object.prototype.hasOwnProperty.call(NUMBER_CONVENTIONS, primary) ? NUMBER_CONVENTIONS[primary] : undefined;
}

interface NumberToken {
  readonly value: string;
  readonly raw: string;
  readonly start: number;
  readonly end: number;
}

export interface Extracted {
  readonly numbers: readonly NumberToken[];
  readonly units: readonly string[];
  readonly identifiers: readonly string[];
  readonly urls: readonly string[];
  readonly code: readonly string[];
  readonly placeholders: readonly string[];
  readonly markdown: readonly string[];
  /** The text with code, URLs, placeholders and identifiers blanked, used for number and script reading. */
  readonly stripped: string;
}

const BLANK = '\u0001';
const blank = (match: string): string => BLANK.repeat(match.length);

const CODE_SPAN = /(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g;
const URL = /\b(?:https?:\/\/|www\.)[^\s<>"'\u0001]+/gi;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;
const PLACEHOLDERS = [
  /\{\{[^{}\n]*\}\}/g,
  /\$\{[^{}\n]*\}/g,
  /\{[A-Za-z0-9_.]*\}/g,
  /%\([A-Za-z_][A-Za-z0-9_]*\)[sdif]/g,
  /%(?:\d+\$)?[sdif]/g,
  /⟦[^⟧\n]*⟧/g,
  /<<[^<>\n]*>>/g,
  /<\/?[A-Za-z][^<>\n]*>/g,
];
const IDENTIFIER = /(?<![\p{L}\p{N}_])(?:[\p{L}_][\p{L}\p{N}_]*\d[\p{L}\p{N}_]*|[\p{L}\d]+_[\p{L}\p{N}_]+)(?:\.[\p{L}\p{N}_]+)*/gu;
// Longest symbols first so that `kHz` is not read as `k`.
const UNIT_SYMBOLS = [
  'KiB', 'MiB', 'GiB', 'TiB', 'kbps', 'Mbps', 'Gbps', 'kHz', 'MHz', 'GHz', 'kW', 'mV', 'mA', 'rpm', 'fps', 'mph', 'px', 'pt',
  'KB', 'MB', 'GB', 'TB', 'Kb', 'Mb', 'Gb', 'Tb', 'kb', 'mb', 'gb', 'tb', 'Hz', 'dB', 'ms', 'ns', 'km', 'cm', 'mm', 'kg', 'mg', 'ml',
  'min', '%', '°C', '°F', '°', 's', 'm', 'g', 'l', 'h',
  // Pressure, force, electrical, energy and volume symbols, prefixed forms included: kPa and Pa differ by a factor of 1000.
  'Pa', 'kPa', 'hPa', 'MPa', 'GPa', 'bar', 'mbar', 'N', 'kN', 'V', 'kV', 'W', 'MW', 'GW', 'mW', 'kA',
  'J', 'kJ', 'MJ', 'Wh', 'kWh', 'MWh', 'cal', 'kcal', 'mL', 'L', 'mol', 'nm', 'lb', 'oz', 'ft', 'yd',
  // Pressure, force, electrical, energy and volume symbols, prefixed forms included: kPa and Pa differ by a factor of 1000.
];
const UNIT = new RegExp(`^[ \\u00a0]?(${[...UNIT_SYMBOLS].sort((a, b) => b.length - a.length).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}_])`, 'u');

function blankAll(text: string, pattern: RegExp, into: string[], pick?: (m: RegExpMatchArray) => string): string {
  return text.replace(pattern, (...args) => {
    const match = args.slice(0, args.length - 2) as unknown as RegExpMatchArray;
    const whole = String(args[0]);
    into.push(pick ? pick(match) : whole);
    return blank(whole);
  });
}

/** The hyphen-minus and the Unicode minus sign (U+2212) are one sign. */
const isMinus = (ch: string | undefined): boolean => ch === '-' || ch === String.fromCodePoint(0x2212);
const isDigit =(ch: string | undefined): boolean => ch !== undefined && ch >= '0' && ch <= '9';

/** Reads the numbers of a text. With no convention a number is a run of digits joined by `.` or `,` and compared as written. */
export function scanNumbers(text: string, convention: NumberConvention | undefined): NumberToken[] {
  const found: NumberToken[] = [];
  let i = 0;
  while (i < text.length) {
    if (!isDigit(text[i])) {
      i++;
      continue;
    }
    // A minus directly before the digits is a sign unless a letter, digit or closing bracket precedes it (a range, a hyphen).
    const signed = isMinus(text[i - 1]) &&!/[\p{L}\p{N}_)\]]/u.test(text[i - 2] ?? '');
    const sign = signed ? '-' : '';
    const start = signed ? i - 1 : i;
    let j = i;
    while (isDigit(text[j])) j++;
    if (convention === undefined) {
      while ((text[j] === '.' || text[j] === ',') && isDigit(text[j + 1])) {
        j++;
        while (isDigit(text[j])) j++;
      }
      const raw = text.slice(start, j);
      found.push({ value: sign + text.slice(i, j), raw, start, end: j });
      i = j;
      continue;
    }
    let integer = text.slice(i, j);
    // Thousands groups: a first group of one to three digits, then separators each followed by exactly three digits.
    if (integer.length <= 3) {
      while (convention.thousands.includes(text[j] ?? '') && isDigit(text[j + 1]) && isDigit(text[j + 2]) && isDigit(text[j + 3]) && !isDigit(text[j + 4])) {
        integer += text.slice(j + 1, j + 4);
        j += 4;
      }
    }
    let fraction = '';
    if (text[j] === convention.decimal && isDigit(text[j + 1])) {
      let k = j + 1;
      while (isDigit(text[k])) k++;
      fraction = text.slice(j + 1, k).replace(/0+$/, '');
      j = k;
    }
    // The value is the exact decimal string: insignificant trailing fractional zeros are dropped, nothing is rounded.
    found.push({ value: sign + (fraction === '' ? integer : `${integer}.${fraction}`), raw: text.slice(start, j), start, end: j });
    i = j;
  }
  return found;
}

const count = (text: string, ch: string): number => text.split(ch).length - 1;

/** Drops sentence punctuation from the end of a URL; a closing bracket stays when the URL itself opened it. */
function urlWithoutSentenceEnd(url: string): string {
  let end = url;
  for (;;) {
    const last = end[end.length - 1];
    if (last !== undefined && '.,;:!?'.includes(last)) end = end.slice(0, -1);
    else if (last === ')' && count(end, ')') > count(end, '(')) end = end.slice(0, -1);
    else if (last === ']' && count(end, ']') > count(end, '[')) end = end.slice(0, -1);
    else return end;
  }
}

function markdownMarkers(text: string): string[] {
  const markers: string[] = [];
  let ordinal = 0;
  for (const line of text.split(/\r?\n/)) {
    const found: string[] = [];
    const fence = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) found.push(`fence:${fence[1]![0]}`);
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) found.push('hr');
    else {
      const heading = /^\s{0,3}(#{1,6})(?=\s|$)/.exec(line);
      if (heading) found.push(`heading:${heading[1]!.length}`);
      const quote = /^\s*(>+)/.exec(line);
      if (quote) found.push(`quote:${quote[1]!.length}`);
      const bullet = /^\s*([-*+])(?=\s)/.exec(line);
      if (bullet) found.push(`bullet:${bullet[1]}`);
      const ordered = /^\s*\d+([.)])(?=\s)/.exec(line);
      if (ordered) found.push(`ordered:${ordered[1]}`);
      if (/^\s*\|?[\s:-]*-[\s:-]*(\|[\s:-]*)+$/.test(line) && line.includes('-')) found.push(`table_separator:${line.replace(/\s+/g, '')}`);
      else if (line.includes('|')) found.push(`table_pipes:${line.split('|').length - 1}`);
    }
    for (const marker of found) markers.push(`${ordinal}:${marker}`);
    if (found.length > 0) ordinal++;
  }
  for (const inline of ['**', '__', '~~', '](', '![']) {
    const count = text.split(inline).length - 1;
    for (let n = 0; n < count; n++) markers.push(`inline:${inline}`);
  }
  return markers;
}

/** Extracts every protected token class of a text under the number convention of its language. */
export function extractTokens(text: string, convention: NumberConvention | undefined): Extracted {
  const code: string[] = [];
  const urls: string[] = [];
  const placeholders: string[] = [];
  const identifiers: string[] = [];
  const units: string[] = [];
  let work = blankAll(text, CODE_SPAN, code);
  const markdown = markdownMarkers(work);
  work = blankAll(work, URL, urls, (m) => urlWithoutSentenceEnd(String(m[0])));
  work = blankAll(work, EMAIL, urls);
  for (const pattern of PLACEHOLDERS) work = blankAll(work, pattern, placeholders);
  work = blankAll(work, IDENTIFIER, identifiers);
  const numbers = scanNumbers(work, convention);
  for (const number of numbers) {
    const unit = UNIT.exec(work.slice(number.end, number.end + 8));
    if (unit) units.push(unit[1]!);
  }
  return { numbers, units, identifiers, urls, code, placeholders, markdown, stripped: work };
}

/** Multiset difference: what `source` has that `target` lacks, and what `target` has that `source` lacks. */
export function multisetDiff(source: readonly string[], target: readonly string[]): { missing: string[]; added: string[] } {
  const counts = new Map<string, number>();
  for (const token of target) counts.set(token, (counts.get(token) ?? 0) + 1);
  const missing: string[] = [];
  for (const token of source) {
    const left = counts.get(token) ?? 0;
    if (left > 0) counts.set(token, left - 1);
    else missing.push(token);
  }
  const added: string[] = [];
  for (const [token, left] of counts) for (let n = 0; n < left; n++) added.push(token);
  return { missing, added };
}

/**
 * Numbers compare by value. A source number that was carried over into the target character for character is
 * neither lost nor changed, even when the target convention would read it differently (`3.5` left as it is in
 * a Ukrainian sentence); the value comparison applies only to a token that differs.
 */
export function numberDiff(source: readonly NumberToken[], targetText: string, target: readonly NumberToken[]): { missing: string[]; added: string[] } {
  // A target token (and so every character of it) satisfies at most one source number.
  const targetLeft = target.map((token) => ({ token, used: false }));
  const matched = new Set<NumberToken>();
  // Pass 1: numbers carried over character for character. Longest first, so `3.5` claims its range before `3` can;
  // the range must hold only whole, unused target tokens.
  const byLength = [...source].sort((a, b) => b.raw.length - a.raw.length);
  for (const s of byLength) {
    for (let from = 0; ; ) {
      const at = targetText.indexOf(s.raw, from);
      if (at < 0) break;
      const end = at + s.raw.length;
      from = at + 1;
      if (isDigit(targetText[at - 1]) || isDigit(targetText[end])) continue;
      const touched = targetLeft.filter((t) => t.token.start < end && t.token.end > at);
      if (touched.length === 0 || touched.some((t) => t.used || t.token.start < at || t.token.end > end)) continue;
      for (const t of touched) t.used = true;
      matched.add(s);
      break;
    }
  }
  // Pass 2: the remaining numbers compare by value against the target tokens still unused.
  const stillMissing: NumberToken[] = [];
  for (const s of source) {
    if (matched.has(s)) continue;
    const hit = targetLeft.find((t) => !t.used && t.token.value === s.value);
    if (hit) hit.used = true;
    else stillMissing.push(s);
  }
  return { missing: stillMissing.map((t) => t.raw), added: targetLeft.filter((t) => !t.used).map((t) => t.token.raw) };
}
