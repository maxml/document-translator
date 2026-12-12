import { acceptTranslation } from '@document-translator/accepted-translation';
import type { Unit } from '@document-translator/units';

/** What the check needs to know about the pair. */
export interface Languages {
  source: string;
  target: string;
}

export type AcceptResult = { ok: true } | { ok: false; reason: string };
export type AcceptTranslation = (unit: Unit, assembled: string, languages: Languages) => AcceptResult;

/**
 * The check of the assembled text of one unit, by the numbers-and-identifiers check of the accepted-translation
 * package (the unit's source text stands as the block, and its protected spans are already back in the assembled
 * text, so they are compared as part of the text). A block as a whole is checked again, and attached, in finalize.
 */
export const acceptUnit: AcceptTranslation = (unit, assembled, languages) => {
  const result = acceptTranslation({
    block: { id: unit.id, text: unit.text, protectedSpans: [], translatable: true },
    language: languages.target,
    sourceLanguage: languages.source,
    text: assembled,
  });
  return result.ok ? { ok: true } : { ok: false, reason: result.reason };
};
