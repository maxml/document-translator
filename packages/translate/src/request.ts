import type { MemoRequest } from '@document-translator/memo';
import type { Unit } from '@document-translator/units';
import type { TranslateDeps } from './types';

/**
 * The memo request of one unit. The unit stage looks the answer up with it and the finalize stage drops the answer
 * of a rejected block with it, so both name the same entry by construction.
 */
export function memoRequestOf(deps: TranslateDeps, unit: Unit, languages: { source: string; target: string }): MemoRequest {
  return {
    engineId: deps.identity.engineId,
    imageDigest: deps.identity.imageDigest,
    modelVersion: deps.identity.modelVersion,
    source: languages.source,
    target: languages.target,
    format: 'text',
    glossary: 'no-hint',
    text: unit.engineText,
  };
}
