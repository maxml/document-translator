import { createDocument, translatableBlocks } from '@document-translator/document-model';
import type { FormatAdapter, FormatInput } from './port';

export interface ConformanceFixtures {
  /** Files this adapter reads. Each must detect, read to a valid document and, unless `lossy`, write back to the same bytes. */
  readonly own: readonly (FormatInput & { readonly lossy?: boolean })[];
  /** Files of other formats this adapter must not claim. */
  readonly others: readonly FormatInput[];
}

/**
 * The suite every adapter runs (call it inside a spec file). It uses the jest globals, so it is only usable from tests.
 * detect accepts its own fixtures and declines the others; toDocument gives a valid document; fromDocument of an
 * untranslated document gives back the input bytes for the constructs the adapter supports (the fixtures it lists as own).
 */
export function runConformanceSuite(adapter: FormatAdapter, fixtures: ConformanceFixtures): void {
  describe(`format adapter ${adapter.id} conformance`, () => {
    it('has an id and exports to at least itself', () => {
      expect(adapter.id).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(adapter.exportsTo).toContain(adapter.id);
    });
    it('detect accepts its own fixtures', () => {
      expect(fixtures.own.length).toBeGreaterThan(0);
      for (const input of fixtures.own) expect(adapter.detect(input)).toBe(true);
    });
    it('detect declines the fixtures of other formats and never throws', () => {
      expect(fixtures.others.length).toBeGreaterThan(0);
      for (const input of fixtures.others) expect(adapter.detect(input)).toBe(false);
      expect(() => adapter.detect({ bytes: new Uint8Array(0) })).not.toThrow();
    });
    it('toDocument gives a valid document of this format', () => {
      for (const input of fixtures.own) {
        const document = adapter.toDocument(input);
        expect(document.meta.format).toBe(adapter.id);
        // Rebuilding through the one constructor proves nothing invalid got through.
        expect(() =>
          createDocument({ meta: document.meta, blocks: document.blocks.map((b) => ({ ...b })) }),
        ).not.toThrow();
        expect(translatableBlocks(document).every((b) => b.translatable)).toBe(true);
      }
    });
    it('fromDocument of an untranslated document gives back the input bytes', () => {
      for (const input of fixtures.own.filter((f) => !f.lossy)) {
        const out = adapter.fromDocument(adapter.toDocument(input));
        expect(Buffer.from(out).equals(Buffer.from(input.bytes))).toBe(true);
      }
    });
  });
}
