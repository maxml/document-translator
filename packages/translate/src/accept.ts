import type { Unit } from '@document-translator/units';

/**
 * The check of an engine answer before it is accepted. The real check (numbers, units, links, code and
 * identifiers compared with the source) is written elsewhere; the stage only depends on this shape, so the real
 * one is passed in where the stage is built.
 */
export type AcceptResult = { ok: true } | { ok: false; reason: string };
export type AcceptTranslation = (unit: Unit, answer: string) => AcceptResult;

/** Stand-in used until the real check is wired in: refuses an empty answer and nothing else. */
export const acceptNonEmpty: AcceptTranslation = (_unit, answer) =>
  answer.trim() === '' ? { ok: false, reason: 'empty_answer' } : { ok: true };
