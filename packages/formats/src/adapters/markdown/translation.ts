import type { Block } from '@document-translator/document-model';
import { FormatError } from '../../errors';
import { protectedSpansOf } from './inline';
import { htmlStart, isFenceOpen } from './parse';
import type { MarkdownLocator } from './parse';

/** Index in `rest` (a line without its leading whitespace) of the character a backslash must go before so the line cannot open a block, or -1. */
function blockOpenerAt(rest: string, first: boolean): number {
  if (/^#{1,6}(?:[ \t]|$)/.test(rest)) return 0;
  if (rest.startsWith('>')) return 0;
  if (/^[-+*](?:[ \t]|$)/.test(rest)) return 0;
  const ordered = /^(\d{1,9})[.)](?:[ \t]|$)/.exec(rest);
  if (ordered) return ordered[1]!.length;
  if (isFenceOpen(rest)) return 0;
  if (/^([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(rest)) return 0;
  if (/^(?:=+|-+)[ \t]*$/.test(rest)) return 0;
  if (!first && rest.includes('|') && rest.includes('-') && /^[|:\- \t]+$/.test(rest)) return rest.search(/[-:]/);
  if (/^\[[^\]\n]{1,999}\]:/.test(rest)) return 0;
  if (htmlStart(rest, !first)) return 0;
  return -1;
}

/**
 * Makes the text of a translated block safe to put back where the source text was: a line that would start a heading,
 * list, quote, fence, HTML block, table or link definition gets a backslash, so the block keeps its type. A line
 * that starts with a protected span is never touched; if it would start a block anyway, the translation is refused.
 */
function neutralize(text: string, block: Block, locator: MarkdownLocator): string {
  if (block.kind === 'table_cell') return text;
  const atx = block.kind === 'heading' && /^[ \t>]*#/.test(locator.lead);
  if (atx) return text.replace(/(^|[ \t])(#+)$/, '$1\\$2');
  // Only the spans the source had must stay as they are; markup the translator added is escaped like any other text.
  const sourceSpans = new Set(block.protectedSpans.map((span) => block.text.slice(span.start, span.end)));
  const spanStarts = new Set(
    protectedSpansOf(text)
      .filter((span) => sourceSpans.has(text.slice(span.start, span.end)))
      .map((span) => span.start),
  );
  const lines = text.split('\n');
  let position = 0;
  const out = lines.map((line, index) => {
    const start = position;
    position += line.length + 1;
    const body = line.replace(/\r$/, '');
    const indent = body.length - body.trimStart().length;
    const at = blockOpenerAt(body.slice(indent), index === 0);
    if (at === -1) return line;
    const where = indent + at;
    if (spanStarts.has(start + where)) {
      throw new FormatError('protected_content_changed', 'A protected span of the translation would start a new block.');
    }
    return `${line.slice(0, where)}\\${line.slice(where)}`;
  });
  return out.join('\n');
}

/** Throws when a protected span of the source block (inline code, link target, URL, ...) is not in the translated text. */
function requireProtectedSpans(block: Block, text: string): void {
  if (block.protectedSpans.length === 0) return;
  const available = new Map<string, number>();
  for (const span of protectedSpansOf(text)) {
    const key = text.slice(span.start, span.end);
    available.set(key, (available.get(key) ?? 0) + 1);
  }
  for (const span of block.protectedSpans) {
    const key = block.text.slice(span.start, span.end);
    const count = available.get(key) ?? 0;
    if (count > 0) available.set(key, count - 1);
    // A span can be cut differently by its new neighbours (a URL before a full stop of another script); the bytes must still be there.
    else if (!text.includes(key)) {
      throw new FormatError('protected_content_changed', `The translation changes or drops ${JSON.stringify(key.length > 80 ? `${key.slice(0, 77)}...` : key)}.`);
    }
  }
}

/**
 * The text a translated block is written with. This is the one place a translation enters the file: protected
 * spans must come back unchanged (checked on the text that is written), and the text is shaped to the block's place.
 */
export function translatedText(block: Block, locator: MarkdownLocator, translation: string): string {
  let text = translation.trim();
  if (text === '') return block.text;
  if (locator.oneLine) text = text.replace(/\s*\r?\n\s*/g, ' ');
  else text = text.split('\n').filter((line, index) => index === 0 || line.trim() !== '').join('\n');
  if (locator.cell) text = text.replace(/(\\.)|\|/g, (match, escaped: string | undefined) => (escaped ? match : '\\|'));
  text = neutralize(text, block, locator);
  requireProtectedSpans(block, text);
  return text;
}
