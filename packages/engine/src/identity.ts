import { createHash } from 'node:crypto';
import { EngineError } from './errors';
import type { LanguageEntry } from './types';

export function modelsLockChecksum(lockText: string): string {
  return createHash('sha256').update(lockText, 'utf8').digest('hex');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

// Reads info.version from the parsed answer of the engine spec endpoint.
export function parseSpecVersion(value: unknown): string {
  if (isRecord(value)) {
    const info = value['info'];
    if (isRecord(info)) {
      const version = info['version'];
      if (typeof version === 'string' && version.length > 0) {
        return version;
      }
    }
  }
  throw new EngineError('engine_bad_output', 'the engine spec has no version');
}

function compareText(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

function sortedUnique(values: readonly string[]): string[] {
  return Array.from(new Set(values)).sort(compareText);
}

// Fingerprint of the model set: depends only on codes and target sets, not on names or order.
export function languageFingerprint(languages: readonly LanguageEntry[]): string {
  const canonical = [...languages]
    .sort((a, b) => compareText(a.code, b.code))
    .map((entry) => [entry.code, sortedUnique(entry.targets)]);
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex').slice(0, 16);
}

export function buildEngineVersion(
  imageDigest: string,
  specVersion: string,
  languages: readonly LanguageEntry[],
  modelsChecksum?: string,
): string {
  return `${imageDigest}|libretranslate ${specVersion}|models ${languageFingerprint(languages)}|models.lock ${modelsChecksum ?? 'unpinned'}`;
}
