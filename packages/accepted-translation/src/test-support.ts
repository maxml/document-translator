// Test support only. Not exported from the package index.
import { loadThresholds } from './config';
import type { AcceptInput } from './accepted-translation';

/** The working values of the thresholds, as a start-up environment would carry them (the development template holds the same). */
export const WORKING_ENV: Record<string, string> = {
  LENGTH_RATIO_MIN_INPUT_CHARS: '40',
  LENGTH_RATIO_FLOOR: '0.6',
  LENGTH_RATIO_CEILING: '1.6',
  LOW_CONFIDENCE_SHARE: '0.2',
};

export const thresholds = loadThresholds(WORKING_ENV);

// Ukrainian is written in specs with a Latin transliteration and built with String.fromCodePoint.
const DIGRAPHS: Array<[string, number]> = [
  ['shch', 0x449], ['zh', 0x436], ['kh', 0x445], ['ts', 0x446], ['ch', 0x447], ['sh', 0x448],
  ['yi', 0x457], ['ye', 0x454], ['yu', 0x44e], ['ya', 0x44f],
];
const SINGLES: Record<string, number> = {
  a: 0x430, b: 0x431, v: 0x432, h: 0x433, g: 0x491, d: 0x434, e: 0x435, z: 0x437, y: 0x438, i: 0x456, j: 0x439,
  k: 0x43a, l: 0x43b, m: 0x43c, n: 0x43d, o: 0x43e, p: 0x43f, r: 0x440, s: 0x441, t: 0x442, u: 0x443, f: 0x444,
  "'": 0x44c,
};
const capital = (cp: number): number => (cp === 0x491 ? 0x490 : cp === 0x456 ? 0x406 : cp - 0x20);

/**
 * `uk('tsina: 3,5 hb')` gives Ukrainian text. Lower-case Latin letters become Cyrillic letters, `^` before a
 * letter makes the Cyrillic capital, upper-case Latin letters and everything else stay as written, and `/`
 * keeps the next character as written (a lower-case Latin letter inside Ukrainian text).
 */
export function uk(spec: string): string {
  let out = '';
  let i = 0;
  while (i < spec.length) {
    let up = false;
    if (spec[i] === '/') {
      out += spec[i + 1] ?? '';
      i += 2;
      continue;
    }
    if (spec[i] === '^') {
      up = true;
      i++;
    }
    const rest = spec.slice(i);
    const digraph = DIGRAPHS.find(([latin]) => rest.startsWith(latin));
    if (digraph) {
      out += String.fromCodePoint(up ? capital(digraph[1]) : digraph[1]);
      i += digraph[0].length;
      continue;
    }
    const single = SINGLES[rest[0] ?? ''];
    if (single !== undefined) out += String.fromCodePoint(up ? capital(single) : single);
    else out += rest[0] ?? '';
    i++;
  }
  return out;
}

export function block(text: string, protectedSpans: Array<{ start: number; end: number }> = []): AcceptInput['block'] {
  return { id: 'b1', text, protectedSpans, translatable: true };
}

export function input(source: string, translation: string, pair: [string, string] = ['en', 'uk'], spans: Array<{ start: number; end: number }> = []): AcceptInput {
  return { block: block(source, spans), sourceLanguage: pair[0], language: pair[1], text: translation, thresholds };
}
