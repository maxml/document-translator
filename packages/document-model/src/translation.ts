import { createDocument, validLanguage } from './document';
import type { Document } from './document';
import { DocumentModelError } from './errors';

/**
 * Returns a new document where the block holds `translation` for `language`. The source text, the translations
 * of other languages and every other block are unchanged; the input document is not modified. A translation
 * already held for the same language is replaced.
 */
export function attachTranslation(document: Document, blockId: string, language: string, translation: string): Document {
  if (!validLanguage(language)) throw new DocumentModelError('invalid_language');
  if (typeof translation !== 'string') throw new DocumentModelError('invalid_translation');
  const target = document.block(blockId);
  if (!target) throw new DocumentModelError('unknown_block', blockId);
  if (!target.translatable) throw new DocumentModelError('not_translatable', blockId);
  return createDocument({
    meta: document.meta,
    blocks: document.blocks.map((block) =>
      block.id === blockId ? { ...block, translations: { ...block.translations, [language]: translation } } : block,
    ),
  });
}

/** The translation of a block for a language, or undefined. */
export function translationOf(document: Document, blockId: string, language: string): string | undefined {
  const translations = document.block(blockId)?.translations;
  return translations !== undefined && Object.prototype.hasOwnProperty.call(translations, language) ? translations[language] : undefined;
}
