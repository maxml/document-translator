import type { Block, Document } from '@document-translator/document-model';
// The only production importer of the unchecked subpath: a translation enters a document only as an AcceptedTranslation.
import { attachTranslation } from '@document-translator/document-model/unchecked';
import { processThresholds } from './config';
import type { Thresholds } from './config';
import { AcceptedTranslationError, acceptedTranslationMessages } from './errors';
import type { RejectionReason } from './errors';
import { judgeLength } from './length-ratio';
import { TOKEN_CLASSES, conventionOf, extractTokens, multisetDiff, numberDiff, primaryLanguage } from './tokens';
import type { TokenClass } from './tokens';

const TOKEN = Symbol('accepted-translation.construct');

/**
 * A translation that passed the check. The class has no public constructor: the only producer is
 * acceptTranslation (or the `retry` of its rejection, which calls it). The record is frozen.
 */
export class AcceptedTranslation {
  readonly blockId: string;
  readonly language: string;
  readonly text: string;
  /** The source text the check compared against; attachAccepted refuses a block whose text differs. */
  readonly sourceText: string;
  private readonly brand = 'accepted-translation';

  /** @internal use acceptTranslation */
  constructor(token: symbol, blockId: string, language: string, text: string, sourceText: string) {
    if (token !== TOKEN) throw new AcceptedTranslationError('not_accepted_translation', 'use acceptTranslation');
    this.blockId = blockId;
    this.language = language;
    this.text = text;
    this.sourceText = sourceText;
    Object.freeze(this);
  }
}

/** True for a value made by acceptTranslation. */
export function isAcceptedTranslation(value: unknown): value is AcceptedTranslation {
  return value instanceof AcceptedTranslation;
}

export interface TokenDifference {
  readonly missing: readonly string[];
  readonly added: readonly string[];
}

export interface Rejection {
  readonly ok: false;
  /** The first reason by priority; `reasons` lists all of them. */
  readonly reason: RejectionReason;
  readonly reasons: readonly RejectionReason[];
  readonly message: string;
  readonly next_step: string;
  /** Per token class that differs: what is missing from the text and what it adds. */
  readonly tokens: Readonly<Partial<Record<TokenClass | 'protected_spans', TokenDifference>>>;
  readonly ratio?: number;
  /** A repair of this block goes through the same check against the same block. */
  retry(repaired: string): AcceptResult;
}

export type AcceptResult = { readonly ok: true; readonly value: AcceptedTranslation } | Rejection;

export interface AcceptInput {
  readonly block: Pick<Block, 'id' | 'text' | 'protectedSpans' | 'translatable'>;
  /** Target language code. */
  readonly language: string;
  /** Source language code; when absent or not in the convention table numbers compare as written. */
  readonly sourceLanguage?: string;
  /** The engine answer, an agent edit or a chat edit. */
  readonly text: string;
  readonly thresholds?: Thresholds;
}

const CLASS_REASON: Record<TokenClass | 'protected_spans', RejectionReason> = {
  numbers: 'numbers_changed',
  units: 'units_changed',
  identifiers: 'identifiers_changed',
  urls: 'urls_changed',
  code: 'code_changed',
  placeholders: 'placeholders_changed',
  protected_spans: 'protected_span_lost',
  markdown: 'markdown_structure_broken',
};

const PRIORITY: readonly RejectionReason[] = [
  'empty_output',
  'numbers_changed',
  'units_changed',
  'identifiers_changed',
  'urls_changed',
  'code_changed',
  'placeholders_changed',
  'protected_span_lost',
  'markdown_structure_broken',
  'output_too_short',
  'output_too_long',
  'untranslated_output',
];

const SCRIPT: Record<string, RegExp> = { uk: /\p{Script=Cyrillic}/u, en: /\p{Script=Latin}/u, de: /\p{Script=Latin}/u };
const WORD = /\p{L}{2,}/gu;

/** Output copied back, or written in the other script, for a text long enough to be sure. */
function untranslated(sourceStripped: string, outputStripped: string, language: string): boolean {
  const norm = (s: string): string => s.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  const words = (s: string): number => (s.match(WORD) ?? []).length;
  if (norm(sourceStripped) === norm(outputStripped) && words(sourceStripped) >= 3 && Array.from(norm(sourceStripped)).length >= 20) return true;
  const expected = SCRIPT[primaryLanguage(language) ?? ''];
  if (expected === undefined) return false;
  const letters = outputStripped.replace(/[^\p{L}]/gu, '');
  return words(outputStripped) >= 3 && letters.length > 0 && !expected.test(letters);
}

function spanTexts(block: AcceptInput['block']): string[] {
  return block.protectedSpans.map((span) => block.text.slice(span.start, span.end));
}

function occurrences(text: string, needle: string): number {
  if (needle === '') return 0;
  let count = 0;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) count++;
  return count;
}

/**
 * The one door. Returns an AcceptedTranslation only when the answer is not empty, was translated, has a
 * length in range and carries exactly the numbers, units, identifiers, URLs, code spans, placeholders,
 * protected spans and Markdown markers of the source block (as multisets; order may change).
 * A rejection lists, per class, what is missing and what was added, and is never stored as a translation.
 */
export function acceptTranslation(input: AcceptInput): AcceptResult {
  const { block, language, sourceLanguage, text } = input;
  if (typeof text !== 'string' || typeof language !== 'string' || typeof block?.text !== 'string' || typeof block.id !== 'string') {
    throw new AcceptedTranslationError('invalid_input');
  }
  if (primaryLanguage(language) === undefined || !/^[A-Za-z]{2,3}([-_][A-Za-z0-9]+)*$/.test(language)) {
    throw new AcceptedTranslationError('unknown_language', language);
  }
  if (!block.translatable) throw new AcceptedTranslationError('invalid_input', 'block is not translatable');
  const thresholds = input.thresholds ?? processThresholds();

  // Numbers are read by the convention of each side's language; a pair with a language the table lacks compares raw strings.
  const sourceConvention = conventionOf(sourceLanguage);
  const targetConvention = conventionOf(language);
  const pairKnown = sourceConvention !== undefined && targetConvention !== undefined;
  const source = extractTokens(block.text, pairKnown ? sourceConvention : undefined);
  const target = extractTokens(text, pairKnown ? targetConvention : undefined);

  const tokens: Partial<Record<TokenClass | 'protected_spans', TokenDifference>> = {};
  const reasons = new Set<RejectionReason>();
  const note = (cls: TokenClass | 'protected_spans', diff: { missing: string[]; added: string[] }): void => {
    if (diff.missing.length === 0 && diff.added.length === 0) return;
    tokens[cls] = diff;
    reasons.add(CLASS_REASON[cls]);
  };

  const length = judgeLength(block.text, text, thresholds);
  if (!length.ok) reasons.add(length.reason);
  // Every rejection lists the real per-class differences, an empty answer included (empty_output stays the primary reason).
  note('numbers', numberDiff(source.numbers, target.stripped, target.numbers));
  for (const cls of TOKEN_CLASSES) {
    if (cls === 'numbers') continue;
    note(cls, multisetDiff(source[cls], target[cls]));
  }
  const lost: string[] = [];
  for (const span of new Set(spanTexts(block))) {
    const have = occurrences(block.text, span);
    const kept = occurrences(text, span);
    for (let n = kept; n < have; n++) lost.push(span);
  }
  note('protected_spans', { missing: lost, added: [] });
  if ((length.ok || length.reason !== 'empty_output') && untranslated(source.stripped, target.stripped, language)) reasons.add('untranslated_output');

  if (reasons.size === 0) return { ok: true, value: new AcceptedTranslation(TOKEN, block.id, language, text, block.text) };

  const ordered = PRIORITY.filter((r) => reasons.has(r));
  const reason = ordered[0]!;
  const entry = acceptedTranslationMessages[reason];
  const rejection: Rejection = {
    ok: false,
    reason,
    reasons: ordered,
    message: entry.message,
    next_step: entry.next_step,
    tokens,
    ...(length.ratio === undefined ? {} : { ratio: length.ratio }),
    retry: (repaired: string): AcceptResult => acceptTranslation({ ...input, text: repaired }),
  };
  return rejection;
}

/**
 * Attaches an accepted translation to its block of a document. The document model only receives text through
 * here from a pipeline stage; a block whose source text is not the one the check compared against is refused.
 */
export function attachAccepted(document: Document, accepted: AcceptedTranslation): Document {
  if (!isAcceptedTranslation(accepted)) throw new AcceptedTranslationError('not_accepted_translation');
  const block = document.block(accepted.blockId);
  if (block !== undefined && block.text !== accepted.sourceText) throw new AcceptedTranslationError('stale_source', accepted.blockId);
  return attachTranslation(document, accepted.blockId, accepted.language, accepted.text);
}
