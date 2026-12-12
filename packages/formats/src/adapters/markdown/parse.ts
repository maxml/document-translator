import { createDocument, deriveBlockId } from '@document-translator/document-model';
import type { BlockInput, Document, JsonValue } from '@document-translator/document-model';
import { FormatError } from '../../errors';
import type { FormatInput } from '../../port';
import { protectedSpansOf } from './inline';

export const MARKDOWN_LIMITS = {
  /** Largest file read, in bytes. */
  maxBytes: 10 * 1024 * 1024,
  /** Deepest block quote nesting read. Real documents stay far below this. */
  maxQuoteDepth: 100,
  /** Longest time a parse may take, in milliseconds. */
  maxMillis: 20_000,
} as const;

export type MarkdownLimits = { -readonly [K in keyof typeof MARKDOWN_LIMITS]: number };

/** What the adapter keeps in `meta.adapter`: the bytes between the blocks, so everything that is not translatable text is written back untouched. */
export interface MarkdownMeta {
  bom: string;
  /** gaps[i] is the file text before block i; gaps[blocks.length] is the text after the last block. */
  gaps: string[];
}

/** What the adapter keeps in a block's locator: the whitespace and markers outside its text, and how to re-indent its lines. */
export interface MarkdownLocator {
  /** Everything on the first line before the text: quote markers, indentation, list marker, heading hashes, leading cell space. */
  lead: string;
  /** Everything after the text: trailing whitespace, line break, closing hashes, a setext underline. */
  trail: string;
  /** Prefix of lines 2.. of the block (quote markers and indentation), which the text does not hold. */
  prefixes: string[];
  /** Prefix for lines a translation adds beyond the source lines. */
  fallback: string;
  /** The text must stay on one line (heading, table cell). */
  oneLine: boolean;
  /** The text is a table cell, so `|` in a translation is escaped. */
  cell: boolean;
}

interface Line {
  /** The line without its line break. */
  body: string;
  /** The line break: `\n`, `\r\n` or empty on the last line. */
  eol: string;
}

interface Quote {
  /** The block quote markers and spaces at the start of the line. */
  prefix: string;
  rest: string;
  depth: number;
}

const isSpace = (ch: string | undefined): boolean => ch === ' ' || ch === '\t';

function splitLines(text: string): Line[] {
  const lines: Line[] = [];
  let from = 0;
  while (from < text.length) {
    const at = text.indexOf('\n', from);
    if (at === -1) {
      lines.push({ body: text.slice(from), eol: '' });
      break;
    }
    const cr = at > from && text[at - 1] === '\r';
    lines.push({ body: text.slice(from, cr ? at - 1 : at), eol: cr ? '\r\n' : '\n' });
    from = at + 1;
  }
  return lines;
}

function leadingSpace(text: string): number {
  let i = 0;
  while (isSpace(text[i])) i++;
  return i;
}

/** The width of the leading whitespace in columns: a tab goes to the next multiple of four. `startColumn` is where the text starts on its line. */
function indentColumns(text: string, startColumn = 0): number {
  let column = startColumn;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === ' ') column++;
    else if (text[i] === '\t') column += 4 - (column % 4);
    else break;
  }
  return column - startColumn;
}

const isBlank = (text: string): boolean => text.trim() === '';

/** The block quote markers at the start of the line; at most `limit` of them are taken off. */
function splitQuote(body: string, maxDepth: number, limit = Infinity): Quote {
  let pos = 0;
  let depth = 0;
  for (;;) {
    if (depth >= limit) break;
    let at = pos;
    while (isSpace(body[at])) at++;
    if (body[at] !== '>') break;
    depth++;
    if (depth > maxDepth) throw new FormatError('nesting_too_deep', `Block quotes nest deeper than ${maxDepth}.`);
    at++;
    if (isSpace(body[at])) at++;
    pos = at;
  }
  return { prefix: body.slice(0, pos), rest: body.slice(pos), depth };
}

export function isFenceOpen(rest: string): { char: string; length: number } | null {
  const at = leadingSpace(rest);
  const char = rest[at];
  if (char !== '`' && char !== '~') return null;
  let length = 0;
  while (rest[at + length] === char) length++;
  if (length < 3) return null;
  if (char === '`' && rest.includes('`', at + length)) return null;
  return { char, length };
}

function isHr(rest: string): boolean {
  const at = leadingSpace(rest);
  if (at > 3) return false;
  const char = rest[at];
  if (char !== '-' && char !== '*' && char !== '_') return false;
  let count = 0;
  for (let i = at; i < rest.length; i++) {
    if (rest[i] === char) count++;
    else if (!isSpace(rest[i])) return false;
  }
  return count >= 3;
}

const BLOCK_HTML =
  /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:\s|\/?>|$)/i;
const RAW_HTML = /^<(script|pre|style|textarea)(?:\s|>|$)/i;
const SINGLE_TAG = /^(?:<[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>)\s*$/;

/** The kind of HTML block the line opens: its end condition, or null. `canInterrupt` is false for the kind that cannot interrupt a paragraph. */
export function htmlStart(rest: string, interrupting: boolean): { end: RegExp | null } | null {
  const at = leadingSpace(rest);
  if (at > 3 || rest[at] !== '<') return null;
  const text = rest.slice(at);
  const raw = RAW_HTML.exec(text);
  if (raw) return { end: new RegExp(`</${raw[1]}>`, 'i') };
  if (text.startsWith('<!--')) return { end: /-->/ };
  if (text.startsWith('<?')) return { end: /\?>/ };
  if (text.startsWith('<![CDATA[')) return { end: /\]\]>/ };
  if (/^<![A-Za-z]/.test(text)) return { end: />/ };
  if (BLOCK_HTML.test(text)) return { end: null };
  if (!interrupting && SINGLE_TAG.test(text)) return { end: null };
  return null;
}

interface ListMarker {
  /** The text of the line up to where the item text starts. */
  head: string;
  content: string;
  /** Characters from the line start to the item content, without a task checkbox: the indentation the item's continuation lines have. */
  offset: number;
}

function listMarker(rest: string): ListMarker | null {
  const at = leadingSpace(rest);
  let end = at;
  const ch = rest[at];
  if (ch === '-' || ch === '*' || ch === '+') end = at + 1;
  else {
    let digits = 0;
    while (digits < 10 && rest[at + digits] !== undefined && rest[at + digits]! >= '0' && rest[at + digits]! <= '9') digits++;
    if (digits === 0 || digits > 9) return null;
    const mark = rest[at + digits];
    if (mark !== '.' && mark !== ')') return null;
    end = at + digits + 1;
  }
  if (end < rest.length && !isSpace(rest[end])) return null;
  let content = end;
  while (isSpace(rest[content])) content++;
  if (content >= rest.length) return null;
  const offset = content;
  const task = /^\[[ xX]\][ \t]+/.exec(rest.slice(content, content + 8));
  if (task) content += task[0].length;
  if (content >= rest.length || isBlank(rest.slice(content))) return null;
  return { head: rest.slice(0, content), content: rest.slice(content), offset };
}

const FOOTNOTE = /^ {0,3}\[\^[^\]\s]+\]:[ \t]*/;
const LINK_DEFINITION = /^ {0,3}\[[^\]\n]{1,999}\]:/;

function cellSegments(rest: string): { start: number; end: number }[] {
  // Pipe positions that are not escaped; the cells are the stretches between them.
  const pipes: number[] = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '\\') i++;
    else if (rest[i] === '|') pipes.push(i);
  }
  const segments: { start: number; end: number }[] = [];
  const first = leadingSpace(rest);
  let from = 0;
  let index = 0;
  if (pipes[0] === first) {
    from = first + 1;
    index = 1;
  }
  for (; index < pipes.length; index++) {
    segments.push({ start: from, end: pipes[index]! });
    from = pipes[index]! + 1;
  }
  if (!isBlank(rest.slice(from))) segments.push({ start: from, end: rest.length });
  return segments;
}

function isDelimiterRow(rest: string): boolean {
  if (!rest.includes('-') || !rest.includes('|')) return false;
  const segments = cellSegments(rest);
  if (segments.length === 0) return false;
  return segments.every(({ start, end }) => /^:?-+:?$/.test(rest.slice(start, end).trim()));
}

interface Piece {
  kind: BlockInput['kind'];
  lead: string;
  text: string;
  trail: string;
  prefixes: string[];
  fallback: string;
  oneLine: boolean;
  cell: boolean;
}

function decode(bytes: Uint8Array): string {
  if (bytes.includes(0)) throw new FormatError('binary_in_text');
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new FormatError('invalid_utf8');
  }
}

/** Reads a Markdown file (CommonMark with tables, front matter, task lists and footnotes) into a Document; the file is untrusted. */
export function parseMarkdown(input: FormatInput, limits: MarkdownLimits = { ...MARKDOWN_LIMITS }): Document {
  const started = Date.now();
  if (input.bytes.length > limits.maxBytes) {
    throw new FormatError('input_too_large', `The limit is ${limits.maxBytes} bytes.`);
  }
  let source = decode(input.bytes);
  const bom = source.startsWith('﻿') ? '﻿' : '';
  if (bom) source = source.slice(1);
  const lines = splitLines(source);
  const raw = (from: number, to: number): string => {
    let out = '';
    for (let k = from; k <= to; k++) out += lines[k]!.body + lines[k]!.eol;
    return out;
  };

  const gaps: string[] = [];
  const pieces: Piece[] = [];
  let gap = '';
  const emit = (piece: Piece): void => {
    if (piece.text === '') {
      gap += piece.lead + piece.trail;
      return;
    }
    gaps.push(gap);
    gap = '';
    pieces.push(piece);
  };
  const verbatim = (text: string): void =>
    emit({ kind: 'code', lead: '', text, trail: '', prefixes: [], fallback: '', oneLine: false, cell: false });

  const n = lines.length;
  let i = 0;
  let listActive = false;
  /** Width of the text indent of the last list item: indented code inside a list item starts four columns past it. */
  let listIndent = 0;
  let previousBlank = true;
  let steps = 0;

  if (n > 0 && lines[0]!.body.trimEnd() === '---') {
    for (let j = 1; j < n; j++) {
      const mark = lines[j]!.body.trimEnd();
      if (mark === '---' || mark === '...') {
        verbatim(raw(0, j));
        i = j + 1;
        break;
      }
    }
  }

  const stopsParagraph = (rest: string, depth: number, line: number): boolean => {
    if (isBlank(rest)) return true;
    if (isFenceOpen(rest) || isHr(rest) || listMarker(rest) || htmlStart(rest, true)) return true;
    const at = leadingSpace(rest);
    if (at <= 3 && rest[at] === '#') {
      let hashes = 0;
      while (rest[at + hashes] === '#') hashes++;
      if (hashes <= 6 && (at + hashes === rest.length || isSpace(rest[at + hashes]))) return true;
    }
    if (rest.includes('|') && line + 1 < n) {
      const next = splitQuote(lines[line + 1]!.body, limits.maxQuoteDepth);
      if (next.depth === depth && isDelimiterRow(next.rest)) return true;
    }
    return false;
  };

  /** What a block lives in: the block quotes around it and the indentation of the list items it starts in. */
  interface Container {
    depth: number;
    offset: number;
  }
  /** The text of line `j` inside the container (blank for a blank line that does not end it), or null when the line is outside it. */
  const insideOf = (j: number, container: Container): string | null => {
    const q = splitQuote(lines[j]!.body, limits.maxQuoteDepth, container.depth);
    if (q.depth < container.depth) return null;
    if (isBlank(q.rest)) return '';
    if (container.offset === 0) return q.rest;
    const have = indentColumns(q.rest, q.prefix.length);
    if (have < container.offset) return null;
    return q.rest.slice(Math.min(container.offset, leadingSpace(q.rest)));
  };
  /** The last line of a fenced block that opens on line `from`: the closing fence, or the last line before the container ends. */
  const fenceEnd = (from: number, fence: { char: string; length: number }, container: Container): number => {
    let end = from;
    for (let j = from + 1; j < n; j++) {
      const inner = insideOf(j, container);
      if (inner === null) break;
      if (!isBlank(inner)) end = j;
      const closing = splitQuote(inner, limits.maxQuoteDepth).rest.trim();
      if (closing.length >= fence.length && closing.split(fence.char).join('') === '') return j;
    }
    return end;
  };
  /** The last line of an HTML block that opens on line `from`: its end condition, or the last line before a blank line or the end of the container. */
  const htmlEnd = (from: number, opener: string, html: { end: RegExp | null }, container: Container): number => {
    let end = from;
    if (html.end && html.end.test(opener)) return end;
    for (let j = from + 1; j < n; j++) {
      const inner = insideOf(j, container);
      if (inner === null) break;
      if (!html.end && isBlank(inner)) break;
      if (!isBlank(inner)) end = j;
      if (html.end && html.end.test(inner)) return j;
    }
    return end;
  };
  /** The last line of an indented code block that starts on line `from` (blank lines inside it stay, blank lines after it do not). */
  const indentedCodeEnd = (from: number, quote: Quote, codeIndent: number): number => {
    let end = from;
    for (let probe = from + 1; probe < n; probe++) {
      const next = splitQuote(lines[probe]!.body, limits.maxQuoteDepth, quote.depth);
      if (next.depth !== quote.depth) break;
      if (isBlank(next.rest)) continue;
      if (indentColumns(next.rest, next.prefix.length) < codeIndent) break;
      end = probe;
    }
    return end;
  };
  /** The last line of a link reference definition that starts on line `from` (destination and title may follow on later lines), or -1 when line `from` does not start one. */
  const definitionEnd = (from: number, depth: number): number => {
    const first = splitQuote(lines[from]!.body, limits.maxQuoteDepth, depth);
    const head = /^ {0,3}\[[^\]\n]{1,999}\]:[ \t]*/.exec(first.rest);
    if (!head || first.rest.startsWith('[^', leadingSpace(first.rest))) return -1;
    const sameDepth = (j: number): string | null => {
      if (j >= n) return null;
      const q = splitQuote(lines[j]!.body, limits.maxQuoteDepth, depth);
      return q.depth === depth && !isBlank(q.rest) ? q.rest.trim() : null;
    };
    let end = from;
    let tail = first.rest.slice(head[0].length).trim();
    const onNextLine = tail === '';
    if (onNextLine) {
      const next = sameDepth(from + 1);
      if (next === null) return -1;
      tail = next;
      end = from + 1;
    }
    const destination = /^(?:<[^<>\n]*>|\S+)/.exec(tail);
    if (!destination) return -1;
    // `[note]:` at the end of a line followed by ordinary text is prose, not a definition
    if (onNextLine && tail.slice(destination[0].length).trim() !== '' && !/^\s+["'(]/.test(tail.slice(destination[0].length))) return -1;
    // The title follows the destination on the same line or starts the next line; it may run over several lines.
    const afterDestination = tail.slice(destination[0].length).trim();
    let titleLine = end;
    let title = afterDestination;
    if (title === '') {
      const next = sameDepth(end + 1);
      if (next === null) return end;
      titleLine = end + 1;
      title = next;
    }
    const opener = title[0];
    if (opener !== '"' && opener !== "'" && opener !== '(') return end;
    const closer = opener === '(' ? ')' : opener;
    let text = title;
    let skip = 1;
    for (let j = titleLine; j < Math.min(n, titleLine + 12); j++) {
      const at = text.indexOf(closer, skip);
      if (at !== -1) return text.slice(at + 1).trim() === '' ? j : end;
      const next = sameDepth(j + 1);
      if (next === null) return end;
      text = next;
      skip = 0;
    }
    return end;
  };

  while (i < n) {
    if ((steps++ & 255) === 0 && Date.now() - started > limits.maxMillis) {
      throw new FormatError('parse_timeout', `The limit is ${limits.maxMillis} ms.`);
    }
    const line = lines[i]!;
    const quote = splitQuote(line.body, limits.maxQuoteDepth);
    const rest = quote.rest;
    if (isBlank(rest)) {
      gap += line.body + line.eol;
      previousBlank = true;
      i++;
      continue;
    }
    const wasBlank = previousBlank;
    previousBlank = false;
    const indent = leadingSpace(rest);

    // Outside a list, four columns of indentation after a blank line make code before anything else is looked at (a tab is four columns).
    if (!listActive && wasBlank && indentColumns(rest, quote.prefix.length) >= 4) {
      const end = indentedCodeEnd(i, quote, 4);
      verbatim(raw(i, end));
      i = end + 1;
      continue;
    }

    // A fence or an HTML block can open right after list markers (`- ```js`); it is code like any other and lasts as long as the list item.
    const container: Container = { depth: quote.depth, offset: 0 };
    let opener = rest;
    for (let depth = 0; depth < 50; depth++) {
      const item = listMarker(opener);
      if (!item) break;
      container.offset += item.offset;
      opener = opener.slice(item.offset);
    }
    const inList = container.offset > 0;
    if (inList) opener = splitQuote(opener, limits.maxQuoteDepth).rest;
    const fence = isFenceOpen(opener);
    const itemHtml = inList && !fence ? htmlStart(opener, false) : null;
    if (inList && (fence || itemHtml)) {
      const end = fence ? fenceEnd(i, fence, container) : htmlEnd(i, opener, itemHtml!, container);
      verbatim(raw(i, end));
      i = end + 1;
      listActive = true;
      listIndent = container.offset;
      continue;
    }
    if (fence) {
      const end = fenceEnd(i, fence, container);
      verbatim(raw(i, end));
      i = end + 1;
      if (indent < 2) listActive = false;
      continue;
    }

    if (indent <= 3 && rest[indent] === '#') {
      let hashes = 0;
      while (rest[indent + hashes] === '#') hashes++;
      if (hashes <= 6 && (indent + hashes === rest.length || isSpace(rest[indent + hashes]))) {
        let start = indent + hashes;
        while (isSpace(rest[start])) start++;
        const content = rest.slice(start);
        let end = content.trimEnd().length;
        let j = end;
        while (j > 0 && content[j - 1] === '#') j--;
        if (j < end && (j === 0 || isSpace(content[j - 1]))) {
          while (j > 0 && isSpace(content[j - 1])) j--;
          end = j;
        }
        emit({
          kind: 'heading',
          lead: quote.prefix + rest.slice(0, start),
          text: content.slice(0, end),
          trail: content.slice(end) + line.eol,
          prefixes: [],
          fallback: quote.prefix,
          oneLine: true,
          cell: false,
        });
        i++;
        if (indent < 2) listActive = false;
        continue;
      }
    }

    if (isHr(rest)) {
      gap += line.body + line.eol;
      i++;
      continue;
    }

    const html = htmlStart(rest, false);
    if (html) {
      const end = htmlEnd(i, rest, html, container);
      verbatim(raw(i, end));
      i = end + 1;
      if (indent < 2) listActive = false;
      continue;
    }

    if (rest.includes('|') && i + 1 < n) {
      const next = splitQuote(lines[i + 1]!.body, limits.maxQuoteDepth);
      if (next.depth === quote.depth && isDelimiterRow(next.rest) && cellSegments(rest).length === cellSegments(next.rest).length) {
        let end = i + 1;
        while (end + 1 < n) {
          const candidate = splitQuote(lines[end + 1]!.body, limits.maxQuoteDepth);
          if (candidate.depth !== quote.depth || isBlank(candidate.rest) || !candidate.rest.includes('|')) break;
          end++;
        }
        for (let row = i; row <= end; row++) {
          const l = lines[row]!;
          const q = splitQuote(l.body, limits.maxQuoteDepth);
          if (row === i + 1) {
            gap += l.body + l.eol;
            continue;
          }
          let at = 0;
          gap += q.prefix;
          for (const { start, end: stop } of cellSegments(q.rest)) {
            const cell = q.rest.slice(start, stop);
            const lead = cell.length - cell.trimStart().length;
            const text = cell.trim();
            gap += q.rest.slice(at, start);
            emit({
              kind: 'table_cell',
              lead: cell.slice(0, text === '' ? cell.length : lead),
              text,
              trail: text === '' ? '' : cell.slice(lead + text.length),
              prefixes: [],
              fallback: '',
              oneLine: true,
              cell: true,
            });
            at = stop;
          }
          gap += q.rest.slice(at) + l.eol;
        }
        i = end + 1;
        if (indent < 2) listActive = false;
        continue;
      }
    }

    const definition = LINK_DEFINITION.test(rest) && !rest.startsWith('[^', indent) ? definitionEnd(i, quote.depth) : -1;
    if (definition >= 0) {
      verbatim(raw(i, definition));
      i = definition + 1;
      continue;
    }

    // Indented code is measured in columns (a tab goes to the next multiple of four), inside block quotes as outside.
    const codeIndent = listActive ? listIndent + 4 : 4;
    if (wasBlank && indentColumns(rest, quote.prefix.length) >= codeIndent) {
      const end = indentedCodeEnd(i, quote, codeIndent);
      verbatim(raw(i, end));
      i = end + 1;
      continue;
    }

    // A paragraph, a list item, a footnote definition or a setext heading: lines up to the next block start.
    let kind: BlockInput['kind'] = 'paragraph';
    let head = quote.prefix + rest.slice(0, indent);
    let firstText = rest.slice(indent);
    let markerWidth = 0;
    const marker = listMarker(rest);
    const footnote = marker ? null : FOOTNOTE.exec(rest);
    if (marker) {
      kind = 'list_item';
      head = quote.prefix + marker.head;
      firstText = marker.content;
      markerWidth = marker.head.length;
      listActive = true;
      listIndent = marker.head.length;
    } else if (footnote) {
      kind = 'list_item';
      head = quote.prefix + footnote[0];
      firstText = rest.slice(footnote[0].length);
      markerWidth = footnote[0].length;
    } else if (indent < 2) {
      listActive = false;
    }
    let text = firstText + line.eol;
    const prefixes: string[] = [];
    let last = i;
    let underline = '';
    let level = 0;
    for (let j = i + 1; j < n; j++) {
      const next = splitQuote(lines[j]!.body, limits.maxQuoteDepth);
      if (next.depth !== quote.depth) break;
      if (kind === 'paragraph') {
        const mark = /^ {0,3}(=+|-+)[ \t]*$/.exec(next.rest);
        if (mark && next.rest.length < 10000) {
          underline = lines[j]!.body + lines[j]!.eol;
          level = mark[1]![0] === '=' ? 1 : 2;
          last = j;
          break;
        }
      }
      if (stopsParagraph(next.rest, quote.depth, j)) break;
      const pad = leadingSpace(next.rest);
      prefixes.push(next.prefix + next.rest.slice(0, pad));
      text += next.rest.slice(pad) + lines[j]!.eol;
      last = j;
    }
    let trail = '';
    if (underline) {
      trail = underline;
      kind = 'heading';
    }
    const trimmed = text.trimEnd();
    trail = text.slice(trimmed.length) + trail;
    emit({
      kind,
      lead: head,
      text: trimmed,
      trail,
      prefixes,
      fallback: quote.prefix + ' '.repeat(markerWidth),
      oneLine: level > 0,
      cell: false,
    });
    i = last + 1;
  }
  gaps.push(gap);

  let title: string | undefined;
  const blocks: BlockInput[] = pieces.map((piece, index) => {
    if (title === undefined && piece.kind === 'heading') title = piece.text;
    const locator: MarkdownLocator = {
      lead: piece.lead,
      trail: piece.trail,
      prefixes: piece.prefixes,
      fallback: piece.fallback,
      oneLine: piece.oneLine,
      cell: piece.cell,
    };
    return {
      id: deriveBlockId(String(index), piece.text),
      kind: piece.kind,
      text: piece.text,
      locator,
      protectedSpans: piece.kind === 'code' ? [] : protectedSpansOf(piece.text),
    };
  });
  const meta: MarkdownMeta = { bom, gaps };
  return createDocument({
    meta: { format: 'markdown', ...(title !== undefined ? { title } : {}), adapter: meta as unknown as JsonValue },
    blocks,
  });
}
