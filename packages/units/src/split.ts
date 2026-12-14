import { loadUnitLimit } from '@document-translator/config';
import { translatableBlocks } from '@document-translator/document-model';
import type { Block, Document, Timing } from '@document-translator/document-model';
import { UnitsError } from './errors';
import { CLOSE_MARK, OPEN_MARK, SPACE, createUnit, placeholder, placeholderLength } from './unit';
import type { Unit } from './unit';

export interface SplitOptions {
  /** A size below the configured hard maximum. Never above it. */
  maxChars?: number;
  /** The environment the hard maximum is read from; default process.env. */
  env?: Record<string, string | undefined>;
}

/** A piece of a block's text the splitter never cuts through: one grapheme, or one protected span. */
interface Atom {
  start: number;
  end: number;
  /** Index into the block's protected spans, or -1 for plain text. */
  span: number;
  space: boolean;
  /** Characters of engine text this atom costs: its length, or the length of its placeholder. */
  cost: number;
}

const TERMINATORS = new Set(['.', '!', '?', String.fromCodePoint(0x2026), String.fromCodePoint(0x203c), String.fromCodePoint(0x2047)]);
const CJK_TERMINATORS = new Set([0x3002, 0xff01, 0xff1f].map((c) => String.fromCodePoint(c)));
/** Closing punctuation by Unicode property, not by list: General_Category Pe (close punctuation) or Pf (final quote). */
const CLOSING = /^(?:\p{Pe}|\p{Pf})$/u;
/** Straight quotes close only when an earlier quote of the same kind in the block is still open. */
const STRAIGHT_QUOTES = new Set(['"', "'"]);
const LETTER = /^\p{L}/u;
const DIGIT = /^\p{Nd}$/u;

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function longestRun(text: string, mark: string): number {
  let longest = 0;
  let run = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === mark) longest = Math.max(longest, ++run);
    else run = 0;
  }
  return longest;
}

function pieces(text: string, from: number, to: number, maxChars: number, push: (start: number, end: number) => void): void {
  for (const { segment, index } of segmenter.segment(text.slice(from, to))) {
    if (segment.length <= maxChars) {
      push(from + index, from + index + segment.length);
      continue;
    }
    // A grapheme cluster longer than a whole unit (a pile of combining marks): fall back to code points.
    let offset = 0;
    for (const char of segment) {
      push(from + index + offset, from + index + offset + char.length);
      offset += char.length;
    }
  }
}

function buildAtoms(block: Block, maxChars: number, placeholderCost: number): Atom[] {
  const atoms: Atom[] = [];
  const add = (start: number, end: number, span: number): void => {
    const text = block.text.slice(start, end);
    atoms.push({ start, end, span, space: span < 0 && SPACE.test(text), cost: span < 0 ? end - start : placeholderCost });
  };
  let cursor = 0;
  block.protectedSpans.forEach((span, i) => {
    pieces(block.text, cursor, span.start, maxChars, (s, e) => add(s, e, -1));
    add(span.start, span.end, i);
    cursor = span.end;
  });
  pieces(block.text, cursor, block.text.length, maxChars, (s, e) => add(s, e, -1));
  return atoms;
}

class BlockCutter {
  private readonly atoms: Atom[];
  private readonly textOf: (a: Atom) => string;

  /** Per atom: true when it is a straight quote that closes one opened earlier in the block. Computed once, left to right. */
  private readonly straightCloses: boolean[];

  constructor(block: Block, atoms: Atom[], private readonly maxChars: number) {
    this.atoms = atoms;
    this.textOf = (a) => block.text.slice(a.start, a.end);
    this.straightCloses = this.classifyStraightQuotes();
  }

  /**
   * Straight quotes of each kind (" and ' separately) alternate opening, closing, opening... over the whole block, so the state
   * survives sentence boundaries and nesting. A ' between two letters is an apostrophe, not a quote.
   */
  private classifyStraightQuotes(): boolean[] {
    const seen = new Map<string, number>();
    return this.atoms.map((atom, i) => {
      if (atom.span >= 0 || atom.space) return false;
      const mark = this.textOf(atom);
      if (!STRAIGHT_QUOTES.has(mark)) return false;
      if (mark === "'" && this.isLetter(i - 1) && this.isLetter(i + 1)) return false;
      const before = seen.get(mark) ?? 0;
      seen.set(mark, before + 1);
      return before % 2 === 1;
    });
  }

  private isLetter(i: number): boolean {
    const atom = this.atoms[i];
    return atom !== undefined && atom.span < 0 && LETTER.test(this.textOf(atom));
  }

  /** True when atom j is closing punctuation: a Pe or Pf code point, or a straight quote that closes an open one. */
  private closes(j: number): boolean {
    const atom = this.atoms[j];
    if (!atom || atom.span >= 0 || atom.space) return false;
    return CLOSING.test(this.textOf(atom)) || this.straightCloses[j] === true;
  }

  /** True when the boundary before atom i ends a sentence: a terminator (and closers), then whitespace, then more text. */
  private sentenceBoundary(i: number): boolean {
    const atoms = this.atoms;
    const after = atoms[i];
    if (!after || after.space) return false;
    let j = i - 1;
    let spaced = false;
    while (j >= 0 && atoms[j]!.space) {
      j--;
      spaced = true;
    }
    // The closing punctuation belongs to the sentence it closes: the cut comes after it, never between it and the terminator.
    while (j >= 0 && this.closes(j)) j--;
    if (j < 0) return false;
    const last = atoms[j]!;
    if (last.span >= 0) return false;
    const mark = this.textOf(last);
    if (spaced) return TERMINATORS.has(mark) || CJK_TERMINATORS.has(mark);
    // No whitespace after a CJK terminator: the next text must not be closing punctuation still belonging to this sentence.
    return CJK_TERMINATORS.has(mark) && !this.closes(i);
  }

  private wordBoundary(i: number): boolean {
    const before = this.atoms[i - 1]!;
    const after = this.atoms[i];
    return before.space && after !== undefined && !after.space;
  }

  /** Engine length of the core of atoms [from, to): the cost of everything between the first and the last non-space atom. */
  private coreCost(from: number, to: number): number {
    let first = from;
    while (first < to && this.atoms[first]!.space) first++;
    let last = to;
    while (last > first && this.atoms[last - 1]!.space) last--;
    let cost = 0;
    for (let i = first; i < last; i++) cost += this.atoms[i]!.cost;
    return cost;
  }

  /** The end of the next part that starts at atom `from`: the boundary to cut at, or atoms.length for the last part. */
  nextEnd(from: number): number {
    const atoms = this.atoms;
    const n = atoms.length;
    if (this.fits(from, n)) return n;
    let first = from;
    while (first < n && atoms[first]!.space) first++;
    // The farthest non-space atom end whose core still fits; spaces inside the core cost, spaces after it are free.
    let cost = 0;
    let end = first;
    for (let i = first; i < n; i++) {
      cost += atoms[i]!.cost;
      if (atoms[i]!.space) continue;
      if (cost > this.maxChars) break;
      end = i + 1;
    }
    let limit = end;
    while (limit < n && atoms[limit]!.space) limit++;
    for (let b = limit; b > first; b--) if (b < n && this.sentenceBoundary(b) && this.fits(from, b)) return b;
    for (let b = limit; b > first; b--) if (b < n && this.wordBoundary(b) && this.fits(from, b)) return b;
    // No sentence end and no space: cut at a grapheme boundary, backing off so a number is not split.
    let cut = Math.max(end, first + 1);
    while (cut > first + 1 && this.digit(cut - 1) && this.digit(cut)) cut--;
    return cut;
  }

  private fits(from: number, to: number): boolean {
    return this.coreCost(from, to) <= this.maxChars;
  }

  private digit(i: number): boolean {
    const atom = this.atoms[i];
    return atom !== undefined && atom.span < 0 && DIGIT.test(this.textOf(atom));
  }
}

function divideTiming(timing: Timing, cumulative: readonly number[], total: number): Timing[] {
  const duration = timing.endMs - timing.startMs;
  let previous = timing.startMs;
  return cumulative.map((upto, i) => {
    const end = i === cumulative.length - 1 ? timing.endMs : timing.startMs + Math.round((duration * upto) / Math.max(total, 1));
    const part = { startMs: previous, endMs: Math.max(end, previous) };
    previous = part.endMs;
    return part;
  });
}

function splitBlock(block: Block, maxChars: number, env: Record<string, string | undefined>): Unit[] {
  const text = block.text;
  const spans = block.protectedSpans;
  const open = OPEN_MARK.repeat(longestRun(text, OPEN_MARK) + 1);
  const close = CLOSE_MARK.repeat(longestRun(text, CLOSE_MARK) + 1);
  const cost = spans.length === 0 ? 0 : placeholderLength(open, close, spans.length);
  if (cost > maxChars) throw new UnitsError('limit_too_small', `${cost} > ${maxChars}`);
  const atoms = buildAtoms(block, maxChars, cost);
  const ranges: Array<[number, number]> = [];
  if (atoms.length === 0) {
    ranges.push([0, 0]);
  } else {
    const cutter = new BlockCutter(block, atoms, maxChars);
    for (let from = 0; from < atoms.length; ) {
      const to = cutter.nextEnd(from);
      ranges.push([from, to]);
      from = to;
    }
  }
  const spanText = (i: number): string => text.slice(spans[i]!.start, spans[i]!.end);
  const built = ranges.map(([from, to], index) => {
    const start = from < atoms.length ? atoms[from]!.start : text.length;
    const end = to > 0 ? atoms[to - 1]!.end : 0;
    let first = from;
    while (first < to && atoms[first]!.space) first++;
    let last = to;
    while (last > first && atoms[last - 1]!.space) last--;
    const coreStart = first < last ? atoms[first]!.start : end;
    const coreEnd = first < last ? atoms[last - 1]!.end : end;
    const prefix = first < last ? text.slice(start, coreStart) : text.slice(start, end);
    const core = text.slice(coreStart, coreEnd);
    const suffix = first < last ? text.slice(coreEnd, end) : '';
    const unitSpans: string[] = [];
    let engineText = '';
    for (let i = first; i < last; i++) {
      const atom = atoms[i]!;
      if (atom.span < 0) engineText += text.slice(atom.start, atom.end);
      else {
        unitSpans.push(spanText(atom.span));
        engineText += placeholder(open, close, unitSpans.length);
      }
    }
    return { index, start, end, prefix, core, suffix, engineText, unitSpans };
  });
  const timings = block.timing
    ? divideTiming(
        block.timing,
        built.map((b) => b.end),
        text.length,
      )
    : undefined;
  return built.map((b, i) =>
    createUnit(
      {
        blockId: block.id,
        index: b.index,
        count: built.length,
        start: b.start,
        end: b.end,
        prefix: b.prefix,
        suffix: b.suffix,
        core: b.core,
        engineText: b.engineText,
        spans: b.unitSpans,
        open,
        close,
        ...(timings ? { timing: timings[i]! } : {}),
        maxChars,
      },
      env,
    ),
  );
}

/**
 * Cuts the translatable text of a document into units: every character of every translatable block is in exactly one
 * unit, in order. A block whose engine text fits is one unit; a longer one is cut after a sentence end, and where a
 * sentence is longer than the limit at a word boundary, and where there is no space at a grapheme boundary (never inside
 * a number or a protected span). Units do not overlap. Code blocks never reach a unit.
 */
export function splitDocument(document: Document, options: SplitOptions = {}): Unit[] {
  const env = options.env ?? process.env;
  const hardMax = loadUnitLimit(env);
  const maxChars = options.maxChars ?? hardMax;
  if (!Number.isInteger(maxChars) || maxChars < 1) throw new UnitsError('limit_too_small', String(maxChars));
  if (maxChars > hardMax) throw new UnitsError('limit_above_hard_maximum', `${maxChars} > ${hardMax}`);
  const units: Unit[] = [];
  for (const block of translatableBlocks(document)) units.push(...splitBlock(block, maxChars, env));
  return units;
}
