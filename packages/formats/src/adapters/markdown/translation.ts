import type { Block } from '@document-translator/document-model';
import { FormatError } from '../../errors';
import { protectedSpansOf } from './inline';
import { htmlStart, isFenceOpen } from './parse';
import type { MarkdownLocator } from './parse';

/** A text cut at every line ending (`\n`, `\r\n` and a bare `\r` all end a line): lines at even indexes, the endings between them at odd ones. */
export function splitLines(text: string): string[] {
  return text.split(/(\r\n|\r|\n)/);
}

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

/** The complete structural marker a block-opening line starts with: `#` and `##` differ, `-` and `*` differ, `1.` and `1)` and `2.` differ. */
function markerOf(rest: string, at: number): string {
  const marker = /^(?:#{1,6}|\d{1,9}[.)]|[-+*])(?=[ \t]|$)|^>/.exec(rest);
  return marker ? marker[0] : rest.slice(0, at + 1);
}

/** The block syntax each line of the source text starts with, by line index: the complete marker the source block already has at that place. */
function sourceOpeners(text: string): Map<number, string> {
  const openers = new Map<number, string>();
  const parts = splitLines(text);
  for (let p = 0; p < parts.length; p += 2) {
    const line = parts[p]!;
    const rest = line.trimStart();
    const at = blockOpenerAt(rest, p === 0);
    if (at !== -1) openers.set(p / 2, markerOf(rest, at));
  }
  return openers;
}

/**
 * Makes the text of a translated block safe to put back where the source text was: a line that would start a heading,
 * list, quote, fence, HTML block, table or link definition gets a backslash, so the block keeps its type. Syntax the
 * source text already had at the same line (a list inside a list item, a heading inside a list item) is left alone, so
 * an unchanged translation stays byte for byte what it was. A line that starts with a protected span is never touched;
 * if it would start a block anyway, the translation is refused.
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
  const present = sourceOpeners(block.text);
  const parts = splitLines(text);
  let position = 0;
  let kept = 0;
  for (let p = 0; p < parts.length; p += 2) {
    const line = parts[p]!;
    const start = position;
    position += line.length + (parts[p + 1]?.length ?? 0);
    const indent = line.length - line.trimStart().length;
    const rest = line.slice(indent);
    const at = blockOpenerAt(rest, p === 0);
    if (at === -1) continue;
    if (present.get(p / 2) === markerOf(rest, at)) {
      kept++;
      continue;
    }
    const where = indent + at;
    if (spanStarts.has(start + where)) {
      throw new FormatError('protected_content_changed', 'A protected span of the translation would start a new block.');
    }
    parts[p] = `${line.slice(0, where)}\\${line.slice(where)}`;
  }
  // The nested syntax of the source (a heading inside a list item, a list inside a list item) must come back with the same
  // marker at the same line: a changed level or marker, or one that was dropped, is another structure than the source's.
  if (kept !== present.size) {
    throw new FormatError('protected_content_changed', 'The translation changes or drops block syntax the source text has (a heading level, a list marker or a quote marker).');
  }
  return parts.join('');
}

/**
 * Throws unless every protected span of the source block (inline code, link target, URL, ...) is in the translated
 * text exactly, as many times as in the source. The spans of the translation are read by the same scanner as the
 * spans of the source, so a span has to be whole at its boundaries: a URL that is longer or shorter, or code in
 * different backticks, is another span and the source span is missing.
 */
function requireProtectedSpans(block: Block, text: string): void {
  if (block.protectedSpans.length === 0) return;
  const wanted = new Map<string, number>();
  for (const span of block.protectedSpans) {
    const key = block.text.slice(span.start, span.end);
    wanted.set(key, (wanted.get(key) ?? 0) + 1);
  }
  const found = new Map<string, number>();
  for (const span of protectedSpansOf(text)) {
    const key = text.slice(span.start, span.end);
    found.set(key, (found.get(key) ?? 0) + 1);
  }
  for (const [key, count] of wanted) {
    if ((found.get(key) ?? 0) !== count) {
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
  if (locator.oneLine) text = text.replace(/\s*(?:\r\n|\r|\n)\s*/g, ' ');
  else {
    // blank lines are dropped (they would end the block); the line endings that stay are the translation's own
    const parts = splitLines(text);
    let kept = parts[0]!;
    for (let p = 2; p < parts.length; p += 2) if (parts[p]!.trim() !== '') kept += parts[p - 1]! + parts[p]!;
    text = kept;
  }
  if (locator.cell) text = text.replace(/(\\.)|\|/g, (match, escaped: string | undefined) => (escaped ? match : '\\|'));
  text = neutralize(text, block, locator);
  requireProtectedSpans(block, text);
  return text;
}
