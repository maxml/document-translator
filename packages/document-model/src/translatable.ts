import type { Block, Document } from './document';

/**
 * The only source of text for translation: the blocks of the document in order, without the ones that are
 * not translatable (code). Everything downstream asks for text here and nowhere else.
 */
export function translatableBlocks(document: Document): readonly Block[] {
  return document.blocks.filter((block) => block.translatable);
}
