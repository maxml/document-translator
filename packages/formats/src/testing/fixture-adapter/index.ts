import { createDocument, deriveBlockId } from '@document-translator/document-model';
import type { FormatAdapter } from '../../port';

/** A test-only format: a file of lines, each line one paragraph block. It shows what adding a format takes: this one file. */
export const adapter: FormatAdapter = {
  id: 'upper',
  detect: (input) => input.name !== undefined && input.name.endsWith('.upper'),
  toDocument: (input) => {
    const lines = Buffer.from(input.bytes).toString('utf8').split('\n');
    return createDocument({
      meta: { format: 'upper' },
      blocks: lines.map((text, index) => ({
        id: deriveBlockId(String(index), text),
        kind: 'paragraph',
        text,
        locator: { index },
      })),
    });
  },
  fromDocument: (document, options) =>
    Buffer.from(
      document.blocks
        .map((block) => (options?.language !== undefined ? block.translations[options.language] : undefined) ?? block.text)
        .join('\n'),
    ),
  exportsTo: ['upper'],
};
