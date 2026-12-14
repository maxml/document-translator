import { loadUnitLimit } from '@document-translator/config';
import type { Timing } from '@document-translator/document-model';
import { deriveBlockId } from '@document-translator/document-model';
import { UnitsError } from './errors';

const TOKEN = Symbol('units.construct');

/** The characters a placeholder is made of, built from code points so the source stays ASCII. */
export const OPEN_MARK = String.fromCodePoint(0x27e6);
export const CLOSE_MARK = String.fromCodePoint(0x27e7);

/** What the splitter hands to createUnit. */
export interface UnitParts {
  blockId: string;
  /** Position of this part among the parts of its block, from 0. */
  index: number;
  /** Number of parts the block was cut into. */
  count: number;
  /** UTF-16 offsets of the unit text in the block text, end exclusive. */
  start: number;
  end: number;
  /** Whitespace in front of and behind the translatable core; kept out of the engine text, put back by assemble. */
  prefix: string;
  suffix: string;
  /** The source text of the core: what the engine text stands for. */
  core: string;
  /** The core with every protected span replaced by a placeholder: the only text that goes to the engine. */
  engineText: string;
  /** The protected spans of the core, in order, as they stand in the source. */
  spans: readonly string[];
  /** The marks around the number in a placeholder; more than one mark when the plain text itself holds the mark. */
  open: string;
  close: string;
  timing?: Timing;
  /** The hard maximum the unit was cut for; the constructor also holds it to the configured one. */
  maxChars: number;
}

// Whitespace a cut may follow. The non-breaking spaces are left out on purpose: a number written with one
// ("1 000") is never cut in the middle.
export const SPACE = new RegExp('^[\\t\\n\\v\\f\\r \\u1680\\u2000-\\u2006\\u2008-\\u200a\\u2028\\u2029\\u205f\\u3000]+$');
/** Removes the whitespace the splitter treats as whitespace (not the non-breaking spaces) from both ends. */
export function trimSpace(text: string): string {
  // Whole graphemes only, the way the splitter classifies them: a space carrying a combining mark is not whitespace.
  const graphemes = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map((s) => s.segment);
  let start = 0;
  let end = graphemes.length;
  while (start < end && SPACE.test(graphemes[start]!)) start++;
  while (end > start && SPACE.test(graphemes[end - 1]!)) end--;
  return graphemes.slice(start, end).join('');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function placeholder(open: string, close: string, number: number): string {
  return `${open}${number}${close}`;
}

/** Puts the protected spans back into a text that holds their placeholders; refuses a text that does not hold each exactly once. */
export function restoreSpans(text: string, spans: readonly string[], open: string, close: string): string {
  const pattern = new RegExp(`${escapeRegExp(open)}(\\d+)${escapeRegExp(close)}`, 'g');
  const seen = new Set<number>();
  const problems: string[] = [];
  const out = text.replace(pattern, (whole: string, digits: string) => {
    const number = Number(digits);
    if (number < 1 || number > spans.length) {
      problems.push(`unknown ${whole}`);
      return whole;
    }
    if (seen.has(number)) {
      problems.push(`repeated ${whole}`);
      return whole;
    }
    seen.add(number);
    return spans[number - 1]!;
  });
  for (let n = 1; n <= spans.length; n++) if (!seen.has(n)) problems.push(`lost ${placeholder(open, close, n)}`);
  if (problems.length > 0) throw new UnitsError('placeholder_mismatch', problems.join(', '));
  return out;
}

/**
 * One request to the engine: a whole block, or one part of a block that was too long. The only way to get one is
 * createUnit (the splitter calls it), and createUnit refuses an engine text longer than the configured hard maximum.
 */
export class Unit {
  readonly id: string;
  readonly blockId: string;
  readonly index: number;
  readonly count: number;
  readonly start: number;
  readonly end: number;
  /** The exact source text of the unit (whitespace included). The texts of a block's units concatenate to the block text. */
  readonly text: string;
  /** The text to send to the engine: no surrounding whitespace, protected spans replaced by placeholders. */
  readonly engineText: string;
  /** False when the engine text holds nothing but placeholders and whitespace: there is nothing to translate. */
  readonly needsEngine: boolean;
  readonly timing?: Timing;
  private readonly prefix: string;
  private readonly suffix: string;
  private readonly spans: readonly string[];
  private readonly open: string;
  private readonly close: string;

  /** @internal use createUnit */
  constructor(token: symbol, parts: UnitParts, id: string, needsEngine: boolean) {
    if (token !== TOKEN) throw new UnitsError('invalid_unit', 'use createUnit');
    this.id = id;
    this.blockId = parts.blockId;
    this.index = parts.index;
    this.count = parts.count;
    this.start = parts.start;
    this.end = parts.end;
    this.text = parts.prefix + parts.core + parts.suffix;
    this.engineText = parts.engineText;
    this.needsEngine = needsEngine;
    if (parts.timing) this.timing = Object.freeze({ ...parts.timing });
    this.prefix = parts.prefix;
    this.suffix = parts.suffix;
    this.spans = Object.freeze([...parts.spans]);
    this.open = parts.open;
    this.close = parts.close;
    Object.freeze(this);
  }

  /**
   * The unit's text in the target language: the engine's answer with the protected spans put back exactly and the
   * whitespace of the source put back around it. assemble(unit.engineText) is the source text of the unit.
   * Throws placeholder_mismatch when the answer lost, repeated or invented a placeholder.
   */
  assemble(translated: string): string {
    const body = restoreSpans(this.needsEngine ? trimSpace(translated) : translated, this.spans, this.open, this.close);
    return this.prefix + body + this.suffix;
  }
}

function digitsOf(n: number): number {
  return String(n).length;
}

/** The length of the placeholder for the span with this number, for a unit that uses these marks. */
export function placeholderLength(open: string, close: string, number: number): number {
  return open.length + digitsOf(number) + close.length;
}

/** Builds a unit. The choke point of the size limit: a unit whose engine text is over the hard maximum cannot be made. */
export function createUnit(parts: UnitParts, env: Record<string, string | undefined> = process.env): Unit {
  const hardMax = loadUnitLimit(env);
  if (parts.engineText.length > hardMax) {
    throw new UnitsError('unit_too_long', `${parts.engineText.length} > ${hardMax}`);
  }
  if (parts.engineText.length > parts.maxChars) {
    throw new UnitsError('unit_too_long', `${parts.engineText.length} > ${parts.maxChars}`);
  }
  // The engine text must stand for the core exactly: restoring its placeholders gives the core back.
  let restored: string;
  try {
    restored = restoreSpans(parts.engineText, parts.spans, parts.open, parts.close);
  } catch {
    throw new UnitsError('invalid_unit', 'the engine text does not hold each placeholder once');
  }
  if (restored !== parts.core) throw new UnitsError('invalid_unit', 'the engine text does not stand for the core');
  if (parts.end - parts.start !== parts.prefix.length + parts.core.length + parts.suffix.length) {
    throw new UnitsError('invalid_unit', 'the offsets do not match the text');
  }
  const id = deriveBlockId(`${parts.blockId}/${parts.start}-${parts.end}/${parts.maxChars}`, parts.prefix + parts.core + parts.suffix);
  const withoutMarks = parts.engineText.split(new RegExp(`${escapeRegExp(parts.open)}\\d+${escapeRegExp(parts.close)}`, 'g')).join('');
  const unit = new Unit(TOKEN, parts, id, withoutMarks.trim() !== '');
  // The engine round trip must give the source back: assemble(engineText) === text, whatever the whitespace and marks.
  if (unit.assemble(unit.engineText) !== unit.text) throw new UnitsError('invalid_unit', 'the engine text does not assemble back to the source text');
  return unit;
}
