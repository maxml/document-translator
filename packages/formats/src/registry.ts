import type { Document } from '@document-translator/document-model';
import { FormatError } from './errors';
import type { FormatAdapter, FormatInput, FromDocumentOptions } from './port';

export interface FormatRegistry {
  /** Ids of the formats the registry reads, sorted. */
  ids(): readonly string[];
  byId(id: string): FormatAdapter | undefined;
  /** The adapter that recognises the file, or undefined. */
  detect(input: FormatInput): FormatAdapter | undefined;
  /** Reads a file with the adapter that detects it; `unsupported_type` (listing the accepted types) when none does. */
  read(input: FormatInput): Document;
  /** Writes a document with the adapter of its `meta.format`. */
  write(document: Document, options?: FromDocumentOptions): Uint8Array;
}

export function createRegistry(adapters: readonly FormatAdapter[]): FormatRegistry {
  const map = new Map<string, FormatAdapter>();
  for (const adapter of adapters) {
    if (map.has(adapter.id)) throw new Error(`two format adapters have the id ${adapter.id}`);
    map.set(adapter.id, adapter);
  }
  const ids = (): readonly string[] => [...map.keys()].sort();
  const detect = (input: FormatInput): FormatAdapter | undefined => {
    for (const id of ids()) {
      const adapter = map.get(id)!;
      if (adapter.detect(input)) return adapter;
    }
    return undefined;
  };
  return {
    ids,
    byId: (id) => map.get(id),
    detect,
    read(input) {
      const adapter = detect(input);
      if (!adapter) throw new FormatError('unsupported_type', `Accepted types: ${ids().join(', ')}.`);
      return adapter.toDocument(input);
    },
    write(document, options) {
      const adapter = map.get(document.meta.format);
      if (!adapter) throw new FormatError('unsupported_type', `Accepted types: ${ids().join(', ')}.`);
      return adapter.fromDocument(document, options);
    },
  };
}
