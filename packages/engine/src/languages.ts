import { EngineError } from './errors';
import type { LanguageEntry } from './types';

export function parseLanguages(value: unknown): LanguageEntry[] {
  if (!Array.isArray(value)) {
    throw new EngineError('engine_bad_output', 'the engine language list is malformed');
  }
  const result: LanguageEntry[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new EngineError('engine_bad_output', 'the engine language list is malformed');
    }
    const entry = item as Record<string, unknown>;
    if (
      typeof entry.code !== 'string' ||
      typeof entry.name !== 'string' ||
      !Array.isArray(entry.targets) ||
      !entry.targets.every((target: unknown) => typeof target === 'string')
    ) {
      throw new EngineError('engine_bad_output', 'the engine language list is malformed');
    }
    result.push({ code: entry.code, name: entry.name, targets: [...entry.targets] });
  }
  return result;
}

export function assertPair(languages: readonly LanguageEntry[], source: string, target: string): void {
  if (!languages.some((entry) => entry.code === source && entry.targets.includes(target))) {
    throw new EngineError('unsupported_language_pair', 'the engine has no such language pair', {
      source,
      target,
    });
  }
}

export function languageNames(languages: readonly LanguageEntry[]): string[] {
  return languages.map((entry) => entry.name);
}
