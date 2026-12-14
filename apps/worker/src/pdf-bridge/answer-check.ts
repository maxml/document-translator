import { createHash } from 'node:crypto';
import { acceptTranslation } from '@document-translator/accepted-translation';
import type { AcceptResult } from '@document-translator/translate';

const PLACEHOLDER = /\{v\d+\}/g;

/** Placeholders in equal placeholders out: the same `{vN}` tokens with the same counts. */
export function placeholdersMatch(source: string, answer: string): boolean {
  const count = (text: string): string => [...(text.match(PLACEHOLDER) ?? [])].sort().join(',');
  return count(source) === count(answer);
}

/** The string is identified by its text within its job: the ledger subject is derived from the text. */
export function subjectOf(text: string): string {
  return `pdf-${createHash('sha256').update(text).digest('hex').slice(0, 32)}`;
}

/**
 * The one answer check of the PDF path. A whole string, one sentence of it and the joined sentences all pass through this
 * function, so a number written in the convention of the target language (3.5 as 3,5, 100,000 as 100 000) is judged the same
 * way in all three: by the number rule of the acceptance check, and then by the placeholders of the source.
 */
export function checkAnswer(languages: { source: string; target: string }, source: string, candidate: string): AcceptResult {
  const verdict = acceptTranslation({
    block: { id: subjectOf(source), text: source, protectedSpans: [], translatable: true },
    language: languages.target,
    sourceLanguage: languages.source,
    text: candidate,
  });
  if (!verdict.ok) return { ok: false, reason: verdict.reason };
  return placeholdersMatch(source, candidate) ? { ok: true } : { ok: false, reason: 'placeholders_changed' };
}
