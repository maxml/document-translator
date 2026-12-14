/**
 * Sentence-by-sentence translation of one string, for a string the whole-string check refused. Pure: no database, no
 * network. The caller supplies the engine call and the product's answer check.
 *
 * The sentence end of packages/units is private to its splitter (it works on atoms of a block with protected spans and is not
 * exported), so this module uses Intl.Segmenter and repairs the known weak points of it: abbreviations, a lowercase start,
 * whitespace-only parts and placeholders.
 */

/** Calls to the engine that run at once for one string. */
export const MAX_PARALLEL = 4;
/** A string with more sentences than this is kept whole. */
export const MAX_SENTENCES = 40;

/** An unchanged answer is a refusal when the sentence has at least this many words. */
const UNCHANGED_WORDS = 3;

const PLACEHOLDER = /\{v\d+\}/g;
const ABBREVIATIONS = new Set([
  'e.g.', 'i.e.', 'cf.', 'vs.', 'dr.', 'mr.', 'mrs.', 'ms.', 'prof.', 'jr.', 'sr.', 'st.', 'fig.', 'figs.', 'no.', 'nos.', 'approx.', 'inc.', 'ltd.', 'co.',
  'eq.', 'sec.', 'vol.', 'pp.', 'p.', 'al.',
]);
const URL_OR_EMAIL = /(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S+|[^\s@]+@[^\s@]+\.[^\s@]+/giu;
const WORD = /\p{L}{2,}/u;

export type TranslateOneResult = string | null;

export interface SentenceDeps {
  /** The whole string, as the engine asked for it. */
  text: string;
  /** The language of the text: only used to choose the sentence rules. */
  language: string;
  /** Asks the engine for one sentence. An answer, or null for a refusal; a throw is passed on. */
  translateOne: (sentence: string, signal: AbortSignal) => Promise<TranslateOneResult>;
  /** The product's answer check for one source and one answer. */
  accept: (source: string, answer: string) => boolean;
  signal: AbortSignal;
}

export interface SentenceResult {
  text: string;
  /** Sentences the text was cut into. */
  total: number;
  /** Sentences with something to translate that stayed in their source text. */
  kept: string[];
}

function segmenterFor(language: string): Intl.Segmenter {
  try {
    return new Intl.Segmenter(language, { granularity: 'sentence' });
  } catch {
    return new Intl.Segmenter(undefined, { granularity: 'sentence' });
  }
}

function endsWithAbbreviation(part: string): boolean {
  const last = part.trimEnd().split(/\s+/).pop()?.toLowerCase() ?? '';
  return ABBREVIATIONS.has(last.replace(/^[("'“‘[]+/u, ''));
}

/** True when a cut between `before` and `after` falls inside a placeholder. */
function insidePlaceholder(before: string, after: string): boolean {
  const open = before.lastIndexOf('{');
  if (open < 0 || open < before.lastIndexOf('}')) return false;
  const tail = before.slice(open);
  // The cut is inside a placeholder when what follows the open brace so far is a prefix of one that the next part completes.
  return /^\{v?\d*$/.test(tail) && /^\{v\d+\}/.test(tail + after) && !/^\{v\d+\}/.test(tail);
}

/**
 * The sentences of a text. Every character is in exactly one part, in order, so the parts joined give the text back byte for
 * byte: the whitespace after a sentence belongs to that sentence.
 */
export function splitSentences(text: string, language: string): string[] {
  const parts: string[] = [];
  for (const { segment } of segmenterFor(language).segment(text)) {
    const previous = parts[parts.length - 1];
    const merge =
      previous !== undefined &&
      (segment.trim() === '' ||
        previous.trim() === '' ||
        endsWithAbbreviation(previous) ||
        insidePlaceholder(previous, segment) ||
        (/^\p{Ll}/u.test(segment) && /\.\s*$/.test(previous)));
    if (merge) parts[parts.length - 1] = previous + segment;
    else parts.push(segment);
  }
  return parts;
}

function placeholders(text: string): string {
  return (text.match(PLACEHOLDER) ?? []).sort().join(',');
}

/** True when the sentence has words an engine would translate: not only numbers, a formula, an address, a URL or placeholders. */
function hasWords(core: string): boolean {
  return WORD.test(core.replace(PLACEHOLDER, ' ').replace(URL_OR_EMAIL, ' '));
}

/** Words by the Unicode word rules, so a text without spaces (Chinese, Japanese) is counted too. */
function wordCount(core: string, language: string): number {
  let segmenter: Intl.Segmenter;
  try {
    segmenter = new Intl.Segmenter(language, { granularity: 'word' });
  } catch {
    segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
  }
  let count = 0;
  for (const part of segmenter.segment(core)) if (part.isWordLike) count++;
  return count;
}

function failure(signal: AbortSignal): unknown {
  return signal.reason ?? new Error('aborted');
}

/**
 * Translates a string sentence by sentence. A sentence enters the result only as an answer that the check accepted against
 * that sentence, with the same placeholders, and that is not its own source unchanged (three words or more); every other
 * sentence stays in its source text and is listed in `kept`. The joined result is checked once against the whole source; if
 * that fails the whole source is returned and everything that had words counts as kept. An engine error or an aborted signal
 * is thrown. A string of one sentence, or of more than MAX_SENTENCES, makes no call.
 */
export async function translateBySentence(deps: SentenceDeps): Promise<SentenceResult> {
  const { text, language, translateOne, accept, signal } = deps;
  if (signal.aborted) throw failure(signal);
  let parts = splitSentences(text, language);
  // The choke point of the first property: a split that does not give the text back is not used.
  if (parts.join('') !== text) parts = [text];

  const cells = parts.map((part) => {
    const lead = /^\s*/.exec(part)![0];
    const core = part.slice(lead.length).trimEnd();
    return { lead, core, tail: part.slice(lead.length + core.length), translatable: hasWords(core) };
  });
  const wanted = cells.filter((c) => c.translatable);
  const keepAll = (): SentenceResult => ({ text, total: parts.length, kept: wanted.map((c) => c.core) });
  if (parts.length <= 1 || parts.length > MAX_SENTENCES || wanted.length === 0) return keepAll();

  const answers: Array<string | undefined> = new Array(cells.length).fill(undefined);
  let next = 0;
  let failed = false;
  let firstError: { error: unknown } | undefined;
  const worker = async (): Promise<void> => {
    for (;;) {
      if (failed || signal.aborted) return;
      const index = next++;
      const cell = cells[index];
      if (cell === undefined) return;
      if (!cell.translatable) continue;
      try {
        const answer = await translateOne(cell.core, signal);
        if (typeof answer === 'string') answers[index] = answer;
      } catch (error) {
        failed = true;
        firstError ??= { error };
        return;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, wanted.length) }, worker));
  if (firstError !== undefined) throw firstError.error;
  if (signal.aborted) throw failure(signal);

  const kept: string[] = [];
  let changed = false;
  const pieces = cells.map((cell, index) => {
    if (!cell.translatable) return cell.lead + cell.core + cell.tail;
    const raw = answers[index];
    const answer = raw?.trim();
    const usable =
      answer !== undefined &&
      answer !== '' &&
      placeholders(answer) === placeholders(cell.core) &&
      !(answer === cell.core && wordCount(cell.core, language) >=UNCHANGED_WORDS) &&
      accept(cell.core, answer);
    if (!usable) {
      kept.push(cell.core);
      return cell.lead + cell.core + cell.tail;
    }
    changed = true;
    return cell.lead + answer + cell.tail;
  });
  if (!changed) return { text, total: parts.length, kept };
  const joined = pieces.join('');
  if (!accept(text, joined)) return keepAll();
  return { text: joined, total: parts.length, kept };
}
