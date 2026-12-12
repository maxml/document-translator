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
  'psi', 'atm', 'Torr', 'mmHg', 'inHg', '°K',
];
// The separator between the number and its unit is any run of whitespace (space, NBSP, thin space, narrow NBSP, ...).
// Sticky, so it reads at the end of the number in the whole text and no window length can cut a long separator.
const UNIT = new RegExp(`\\s*(${[...UNIT_SYMBOLS].sort((a, b) => b.length - a.length).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}_])`, 'uy');

/** The two characters before a match and the one after it, for a picker that reads its delimiters. */
interface MatchContext {
  readonly before: string;
  readonly after: string;
}

function blankAll(text: string, pattern: RegExp, into: string[], pick?: (m: RegExpMatchArray, context: MatchContext) => string): string {
  return text.replace(pattern, (...args) => {
    const match = args.slice(0, args.length - 2) as unknown as RegExpMatchArray;
    const whole = String(args[0]);
    const offset = Number(args[args.length - 2]);
    const context = { before: text.slice(Math.max(0, offset - 2), offset), after: text.slice(offset + whole.length, offset + whole.length + 1) };
    into.push(pick ? pick(match, context) : whole);
    return blank(whole);
  });
}

const isDigit = (ch: string | undefined): boolean => ch !== undefined && ch >= '0' && ch <= '9';

/** What may stand between a sign and the first digit of its number: whitespace, a currency symbol, a decimal separator. */
const SIGN_PREFIX = /^[\s\p{Sc}.,]$/u;
const LETTER_OR_DIGIT = /^[\p{L}\p{N}]$/u;

/**
 * The position of the sign of the number whose first digit is at `digit`, or -1. One rule: a number token is
 * `[sign][prefix]*[digits or .digits]`, the sign is `-` or U+2212, and between the sign and the first digit only
 * whitespace, currency symbols and decimal separators may stand. The sign belongs to the token's value. The one
 * exception: a hyphen-minus directly after a letter or digit is a range or compound hyphen (`10-20`, `ISO-9001`).
 */
function signPosition(text: string, digit: number): number {
  let p = digit - 1;
  while (p >= 0 && SIGN_PREFIX.test(text[p]!)) p--;
  const ch = text[p];
  if (ch === String.fromCodePoint(0x2212)) return p;
  if (ch === '-' && !(p > 0 && LETTER_OR_DIGIT.test(text[p - 1]!))) return p;
  return -1;
}

/** Drops the insignificant leading zeros of an integer string, keeping one digit: `007` is `7`, `0` stays `0`. */
const withoutLeadingZeros = (integer: string): string => integer.replace(/^0+(?=\d)/, '');

/** Reads the numbers of a text. With no convention a number is a run of digits joined by `.` or `,` and compared as written. */
export function scanNumbers(text: string, convention: NumberConvention | undefined): NumberToken[] {
  const found: NumberToken[] = [];
  let i = 0;
  while (i < text.length) {
    if (!isDigit(text[i])) {
      i++;
      continue;
    }
    const signAt = signPosition(text, i);
    const signed = signAt >= 0;
    const sign = signed ? '-' : '';
    let start = signed ? signAt : i;
    let j = i;
    while (isDigit(text[j])) j++;
    // A leading decimal (`.5`, `,5`): the decimal separator right before the digits, itself not after a letter or digit.
    const separator = text[i - 1];
    const leading =
      (convention === undefined ? separator === '.' || separator === ',' : separator === convention.decimal) && !(i >= 2 && LETTER_OR_DIGIT.test(text[i - 2]!));
    if (leading) {
      if (!signed) start = i - 1;
      const fraction = text.slice(i, j).replace(/0+$/, '');
      const value = convention === undefined ? text.slice(i - 1, j) : fraction === '' ? '0' : `0.${fraction}`;
      found.push({ value: sign + value, raw: text.slice(start, j), start, end: j });
      i = j;
      continue;
    }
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
    integer = withoutLeadingZeros(integer);
    found.push({ value: sign + (fraction === '' ? integer : `${integer}.${fraction}`), raw: text.slice(start, j), start, end: j });
    i = j;
  }
  return found;
}

const count = (text: string, ch: string): number => text.split(ch).length - 1;

/**
 * A bare URL in prose loses only trailing `.,;:!?` and an unbalanced closing bracket; a URL the text delimits
 * explicitly (an autolink `<...>`) is kept exactly. A Markdown link target is read by `blankLinkDestinations`.
 */
function urlWithoutSentenceEnd(url: string, before: string, after: string): string {
  if (before.endsWith('<') && after === '>') return url;
  let end = url;
  for (;;) {
    const last = end[end.length - 1];
    if (last !== undefined && '.,;:!?'.includes(last)) end = end.slice(0, -1);
    else if (last === ')' && count(end, ')') > count(end, '(')) end = end.slice(0, -1);
    else if (last === ']' && count(end, ']') > count(end, '[')) end = end.slice(0, -1);
    else return end;
  }
}

const URL_START = /^(?:https?:\/\/|www\.)/i;

/**
 * The destination of a Markdown link `[..](dest)` by the CommonMark rules: `<...>` up to the closing `>`, otherwise
 * the characters up to the first whitespace or the closing parenthesis that no `(` inside opened; a backslash escapes
 * the next character. The destination is the URL exactly: nothing stripped, nothing added, and whatever stands after
 * the closing parenthesis (sentence punctuation included) is outside it. Returns the destination range or undefined.
 */
function linkDestination(text: string, open: number): { from: number; to: number } | undefined {
  if (text[open] === '<') {
    for (let k = open + 1; k < text.length && text[k] !== '\n'; k++) {
      if (text[k] === '\\') k++;
      else if (text[k] === '>') return { from: open + 1, to: k };
    }
    return undefined;
  }
  let depth = 0;
  for (let k = open; k < text.length; k++) {
    const ch = text[k]!;
    if (ch === '\\') k++;
    else if (/\s/u.test(ch)) return depth === 0 && k > open ? { from: open, to: k } : undefined;
    else if (ch === '(') depth++;
    else if (ch === ')') {
      if (depth === 0) return k > open ? { from: open, to: k } : undefined;
      depth--;
    }
  }
  return undefined;
}

/** Records and blanks the URL destinations of Markdown links, so the prose rules never see them. */
function blankLinkDestinations(text: string, into: string[]): string {
  let out = text;
  for (let at = out.indexOf(']('); at >= 0; at = out.indexOf('](', at + 2)) {
    const range = linkDestination(out, at + 2);
    if (range === undefined) continue;
    const destination = out.slice(range.from, range.to);
    if (!URL_START.test(destination)) continue;
    into.push(destination);
    out = out.slice(0, range.from) + blank(destination) + out.slice(range.to);
  }
  return out;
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
  work = blankLinkDestinations(work, urls);
  work = blankAll(work, URL, urls, (m, context) => urlWithoutSentenceEnd(String(m[0]), context.before, context.after));
  work = blankAll(work, EMAIL, urls);
  for (const pattern of PLACEHOLDERS) work = blankAll(work, pattern, placeholders);
  work = blankAll(work, IDENTIFIER, identifiers);
  const numbers = scanNumbers(work, convention);
  for (const number of numbers) {
    UNIT.lastIndex = number.end;
    const unit = UNIT.exec(work);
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
  // A target token (and so every character of it) satisfies at most one source number. Each source number has
  // candidate claims: a copied spelling (a range of the target text holding only whole target tokens, so it can
  // claim several) or an equal value (one token). The check looks for the assignment of disjoint claims that
  // satisfies the most source numbers, so a copied spelling that fits one number never costs another a match.
  const options = source.map((s) => claimsOf(s, targetText, target));
  const assignment = bestAssignment(options);
  const claimed = new Set<number>();
  const missing: string[] = [];
  source.forEach((s, index) => {
    const claim = assignment[index];
    if (claim === undefined) missing.push(s.raw);
    else for (const token of claim) claimed.add(token);
  });
  return { missing, added: target.filter((_, index) => !claimed.has(index)).map((t) => t.raw) };
}

/** The sets of target token indexes a source number can claim: its copied spellings, then its equal values. */
function claimsOf(s: NumberToken, targetText: string, target: readonly NumberToken[]): number[][] {
  const claims = new Map<string, number[]>();
  const add = (indexes: number[]): void => {
    claims.set(indexes.join(','), indexes);
  };
  for (let from = 0; ; ) {
    const at = targetText.indexOf(s.raw, from);
    if (at < 0) break;
    const end = at + s.raw.length;
    from = at + 1;
    if (isDigit(targetText[at - 1]) || isDigit(targetText[end])) continue;
    const touched: number[] = [];
    target.forEach((t, index) => {
      if (t.start < end && t.end > at) touched.push(index);
    });
    if (touched.length === 0) continue;
    // The range must hold only whole tokens and begin and end on token edges (a sign belongs to its token).
    const first = target[touched[0]!]!;
    const last = target[touched[touched.length - 1]!]!;
    if (touched.some((index) => target[index]!.start < at || target[index]!.end > end) || first.start !== at || last.end !== end) continue;
    add(touched);
  }
  target.forEach((t, index) => {
    if (t.value === s.value) add([index]);
  });
  return [...claims.values()];
}

/**
 * The maximum assignment of one claim per source number (or none) with pairwise disjoint token sets. Numbers that
 * share no target token are solved separately.
 */
function bestAssignment(options: readonly number[][][]): Array<number[] | undefined> {
  const result: Array<number[] | undefined> = options.map(() => undefined);
  // Group the source numbers that can claim a common target token.
  const parent = options.map((_, index) => index);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]!]!;
      x = parent[x]!;
    }
    return x;
  };
  const owner = new Map<number, number>();
  options.forEach((claims, index) => {
    for (const claim of claims) {
      for (const token of claim) {
        const other = owner.get(token);
        if (other === undefined) owner.set(token, index);
        else parent[find(index)] = find(other);
      }
    }
  });
  const groups = new Map<number, number[]>();
  options.forEach((_, index) => {
    const root = find(index);
    groups.set(root, [...(groups.get(root) ?? []), index]);
  });
  for (const members of groups.values()) {
    const solved = solveGroup(members, options);
    members.forEach((index, k) => {
      result[index] = solved[k];
    });
  }
  return result;
}

/**
 * Exact maximum matching of one group. A claim of one target token is an edge of a bipartite graph between source
 * numbers and target tokens, solved by augmenting paths (Kuhn), which is exact. A copied spelling that spans several
 * target tokens (`0.234` read as `0` and `234`) takes all of them, so those are chosen by an exhaustive search over
 * the few numbers that have one; identical numbers are tried in non-decreasing order so that permutations of equal
 * numbers are not explored. There is no node cap and no partial result: the answer is a maximum.
 */
function solveGroup(members: readonly number[], options: readonly number[][][]): Array<number[] | undefined> {
  const compound = members.map((_, k) => k).filter((k) => options[members[k]!]!.some((claim) => claim.length > 1));
  const rawKey = (k: number): string => JSON.stringify(options[members[k]!]);
  let best: Array<number[] | undefined> = members.map(() => undefined);
  let bestCount = -1;
  const chosen: Array<number[] | undefined> = members.map(() => undefined);
  const used = new Set<number>();

  const finish = (): void => {
    const rest = members.map((_, k) => k).filter((k) => chosen[k] === undefined);
    // Kuhn: every remaining number to one free single-token claim.
    const owner = new Map<number, number>();
    const take = (k: number, seen: Set<number>): boolean => {
      for (const claim of options[members[k]!]!) {
        if (claim.length !== 1) continue;
        const token = claim[0]!;
        if (used.has(token) || seen.has(token)) continue;
        seen.add(token);
        const holder = owner.get(token);
        if (holder === undefined || take(holder, seen)) {
          owner.set(token, k);
          return true;
        }
      }
      return false;
    };
    for (const k of rest) take(k, new Set());
    const total = chosen.filter((c) => c !== undefined).length + owner.size;
    if (total > bestCount) {
      bestCount = total;
      best = members.map((_, k) => chosen[k]);
      for (const [token, k] of owner) best[k] = [token];
    }
  };

  const search = (c: number, lowest: Map<string, number>): void => {
    if (bestCount === members.length) return;
    if (c === compound.length) {
      finish();
      return;
    }
    const k = compound[c]!;
    const claims = options[members[k]!]!;
    const key = rawKey(k);
    // Equal numbers are tried as: picks in non-decreasing claim order first, then skips (-2 marks a skip).
    const previous = lowest.get(key) ?? -1;
    if (previous !== -2) {
      for (let n = Math.max(previous, 0); n < claims.length; n++) {
        const claim = claims[n]!;
        if (claim.length < 2 || claim.some((token) => used.has(token))) continue;
        for (const token of claim) used.add(token);
        chosen[k] = claim;
        search(c + 1, new Map(lowest).set(key, n));
        chosen[k] = undefined;
        for (const token of claim) used.delete(token);
      }
    }
    search(c + 1, new Map(lowest).set(key, -2));
  };
  search(0, new Map());
  return best;
}
