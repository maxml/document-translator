import type { FormatAdapter, FormatInput } from '../../port';
import { parseMarkdown } from './parse';
import { writeMarkdown } from './write';

const EXTENSIONS = /\.(?:md|markdown|mdown|mkd)$/i;
const MIME_TYPES = new Set(['text/markdown', 'text/x-markdown']);

/** The Markdown format: CommonMark with tables, front matter, task lists and footnotes. */
export const adapter: FormatAdapter = {
  id: 'markdown',
  detect(input: FormatInput): boolean {
    const mime = input.mimeType?.split(';')[0]?.trim().toLowerCase();
    return (input.name !== undefined && EXTENSIONS.test(input.name)) || (mime !== undefined && MIME_TYPES.has(mime));
  },
  toDocument: (input) => parseMarkdown(input),
  fromDocument: (document, options) => writeMarkdown(document, options?.language),
  exportsTo: ['markdown'],
};
