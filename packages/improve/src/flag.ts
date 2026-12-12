/** What the deterministic checks say about one unit; the unit is sent to the agent only when this is not null. */
export interface FlagInput {
  sourceText: string;
  candidate: string;
  /** The reason the unit check gave, when the candidate failed it. */
  failure: string | null;
}

const squash = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();
const letters = (text: string): number => (text.match(/\p{L}/gu) ?? []).length;
const words = (text: string): number => (text.match(/\p{L}[\p{L}\p{M}'’-]*/gu) ?? []).length;

/**
 * The engine handed the text back unchanged. A short text may be a name or a code, which should stay as it is, so only
 * a text with enough words and letters counts as untranslated.
 */
export function looksUntranslated(sourceText: string, candidate: string): boolean {
  return squash(sourceText) === squash(candidate) && words(sourceText) >= 3 && letters(sourceText) >= 12;
}

/** The reason to improve the unit, or null when nothing is wrong with it and no model call is warranted. */
export function flagReason(input: FlagInput): string | null {
  if (input.failure !== null) return `check_failed:${input.failure}`;
  if (looksUntranslated(input.sourceText, input.candidate)) return 'untranslated';
  return null;
}
