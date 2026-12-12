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

/** What a block lives in: a block quote, or a list item whose content starts at column `col` (a line is inside it when it is indented that far). */
type Container = { kind: 'quote' } | { kind: 'list'; col: number };

const isSpace = (ch: string | undefined): boolean => ch === ' ' || ch === '\t';

function splitLines(text: string): Line[] {
  // `\n`, `\r\n` and a bare `\r` all end a line.
  const lines: Line[] = [];
  const ending = /\r\n|\r|\n/g;
  let from = 0;
  for (let found = ending.exec(text); found !== null; found = ending.exec(text)) {
    lines.push({ body: text.slice(from, found.index), eol: found[0] });
    from = found.index + found[0].length;
  }
  if (from < text.length) lines.push({ body: text.slice(from), eol: '' });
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
  /** Columns from the start of the text to the item content, without a task checkbox (a tab goes to the next multiple of four): the indentation the item's continuation lines have. */
  offset: number;
  /** Characters from the start of the text to where the content starts for the container (the same place as `offset`). */
  width: number;
}

/** The column reached after the first `length` characters of `text`, which starts at `startColumn`; a tab goes to the next multiple of four. */
function columnAfter(text: string, length: number, startColumn: number): number {
  let column = startColumn;
  for (let i = 0; i < length; i++) column += text[i] === '\t' ? 4 - (column % 4) : 1;
  return column;
}

/** A list marker at the start of `rest`, which starts at `startColumn` of its line. */
function listMarker(rest: string, startColumn = 0): ListMarker | null {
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
  // Five or more columns of space after the marker: the content is indented code, and the item content starts one column after the marker.
  const markerEnd = columnAfter(rest, end, startColumn);
  const spaced = columnAfter(rest, content, startColumn) - markerEnd > 4;
  const offset = (spaced ? markerEnd + 1 : columnAfter(rest, content, startColumn)) - startColumn;
  const width = spaced ? end + 1 : content;
  const task = /^\[[ xX]\][ \t]+/.exec(rest.slice(content, content + 8));
  if (task) content += task[0].length;
  if (content >= rest.length || isBlank(rest.slice(content))) return null;
  return { head: rest.slice(0, content), content: rest.slice(content), offset, width };
}

const FOOTNOTE = /^ {0,3}\[\^[^\]\s]+\]:[ \t]*/;
const LINK_DEFINITION = /^[ \t]*\[[^\]\n]{1,999}\]:/;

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
  /** The containers (block quotes and list items, outermost first) the last line that held a block was inside. */
  let chainState: Container[] = [];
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

  /** Takes `body` through the containers of `chain`: how many of them the line continues, and where its remaining text starts. */
  const advance = (body: string, chain: Container[]): { held: number; pos: number; col: number } => {
    let pos = 0;
    let col = 0;
    const skipSpace = (to: number): void => {
      while (pos < body.length && col < to && isSpace(body[pos])) {
        col += body[pos] === '\t' ? 4 - (col % 4) : 1;
        pos++;
      }
    };
    for (let k = 0; k < chain.length; k++) {
      const container = chain[k]!;
      if (container.kind === 'quote') {
        const indent = indentColumns(body.slice(pos), col);
        const at = pos + leadingSpace(body.slice(pos));
        if (indent > 3 || body[at] !== '>') return { held: k, pos, col };
        col = columnAfter(body.slice(pos, at + 1), at + 1 - pos, col);
        pos = at + 1;
        if (isSpace(body[pos])) {
          col += body[pos] === '\t' ? 4 - (col % 4) : 1;
          pos++;
        }
      } else {
        if (isBlank(body.slice(pos))) continue;
        if (col + indentColumns(body.slice(pos), col) < container.col) return { held: k, pos, col };
        skipSpace(container.col);
      }
    }
    return { held: chain.length, pos, col };
  };
  /** The containers that start in `body` from `pos` on (quote markers, list markers), after the ones that held. */
  const opened = (body: string, from: { pos: number; col: number }): { containers: Container[]; pos: number; col: number } => {
    const containers: Container[] = [];
    let { pos, col } = from;
    for (let guard = 0; guard < 150; guard++) {
      const rest = body.slice(pos);
      const indent = indentColumns(rest, col);
      if (indent > 3) break;
      const at = leadingSpace(rest);
      if (rest[at] === '>') {
        containers.push({ kind: 'quote' });
        col = columnAfter(rest, at + 1, col);
        pos += at + 1;
        if (isSpace(body[pos])) {
          col += body[pos] === '\t' ? 4 - (col % 4) : 1;
          pos++;
        }
        continue;
      }
      const item = listMarker(rest, col);
      if (!item) break;
      containers.push({ kind: 'list', col: col + item.offset });
      col += item.offset;
      pos += item.width;
    }
    return { containers, pos, col };
  };
  /** The text of line `j` inside `chain` (empty for a blank line that does not end it) and the column where it starts, or null when the line is outside the chain. */
  const insideOf = (j: number, chain: Container[]): { text: string; col: number } | null => {
    const moved = advance(lines[j]!.body, chain);
    if (moved.held < chain.length) return null;
    const text = lines[j]!.body.slice(moved.pos);
    return { text: isBlank(text) ? '' : text, col: moved.col };
  };
  /** The last line of a fenced block that opens on line `from`: the closing fence, or the last line before the container ends. */
  const fenceEnd = (from: number, fence: { char: string; length: number }, chain: Container[]): number => {
    let end = from;
    for (let j = from + 1; j < n; j++) {
      const inner = insideOf(j, chain);
      if (inner === null) break;
      if (inner.text !== '') end = j;
      // a closing fence has at most three columns of indentation inside its containers (four make it content of the code)
      if (indentColumns(inner.text, inner.col) > 3) continue;
      const closing = inner.text.trim();
      if (closing.length >= fence.length && closing.split(fence.char).join('') === '') return j;
    }
    return end;
  };
  /** The last line of an HTML block that opens on line `from`: its end condition, or the last line before a blank line or the end of the container. */
  const htmlEnd = (from: number, opener: string, html: { end: RegExp | null }, chain: Container[]): number => {
    let end = from;
    if (html.end && html.end.test(opener)) return end;
    for (let j = from + 1; j < n; j++) {
      const inner = insideOf(j, chain);
      if (inner === null) break;
      if (!html.end && inner.text === '') break;
      if (inner.text !== '') end = j;
      if (html.end && html.end.test(inner.text)) return j;
    }
    return end;
  };
  /** The last line of an indented code block that starts on line `from` (blank lines inside it stay, blank lines after it do not). */
  const indentedCodeEnd = (from: number, chain: Container[]): number => {
    let end = from;
    for (let probe = from + 1; probe < n; probe++) {
      const inner = insideOf(probe, chain);
      if (inner === null) break;
      if (inner.text === '') continue;
      if (indentColumns(inner.text, inner.col) < 4) break;
      end = probe;
    }
    return end;
  };
  /** The last line of a link reference definition that starts on line `from` (destination and title may follow on later lines), or -1 when line `from` does not start one. */
  const definitionEnd = (from: number, leaf: string, chain: Container[]): number => {
    const head = /^[ \t]*\[[^\]\n]{1,999}\]:[ \t]*/.exec(leaf);
    if (!head || leaf.startsWith('[^', leadingSpace(leaf))) return -1;
    // the lines after the first are read inside the same containers as the first
    const sameDepth = (j: number): string | null => {
      if (j >= n) return null;
      const inner = insideOf(j, chain);
      return inner !== null && inner.text !== '' ? inner.text.trim() : null;
    };
    const depth = chain.map((c) => (c.kind === 'quote' ? 'q' : String(c.col))).join(',');
    let end = from;
    let tail = leaf.slice(head[0].length).trim();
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
    // Anything else after the destination on its line makes the line a paragraph; a title on the next line that does not
    // parse only means the definition ends with the destination line.
    const failed = afterDestination === '' ? end : -1;
    if (opener !== '"' && opener !== "'" && opener !== '(') return failed;
    const closer = opener === '(' ? ')' : opener;
    // A title may run over any number of lines, up to a blank line. A scan that found no usable closer says so for every
    // definition that starts inside the stretch it covered, so a text of many unclosed titles is read once, not once per line.
    const key = `${depth}:${closer}`;
    const known = titleScans.get(key);
    if (known && titleLine > known.from && (known.exhausted ? titleLine <= known.to : titleLine < known.to)) return failed;
    let text = title;
    let skip = 1;
    for (let j = titleLine; ; j++) {
      let at = -1;
      for (let k = skip; k < text.length; k++) {
        if (text[k] === '\\') k++;
        else if (text[k] === closer) {
          at = k;
          break;
        }
      }
      if (at !== -1) {
        if (text.slice(at + 1).trim() === '') return j;
        titleScans.set(key, { from: titleLine, to: j, exhausted: false });
        return failed;
      }
      const next = sameDepth(j + 1);
      if (next === null) {
        titleScans.set(key, { from: titleLine, to: j, exhausted: true });
        return failed;
      }
      text = next;
      skip = 0;
    }
  };
  /** Per quote depth and title delimiter: the lines a scan for a closing delimiter covered without finding a usable one. */
  const titleScans = new Map<string, { from: number; to: number; exhausted: boolean }>();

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

    // What the line lives in: the containers of the line before that it continues, then the ones it opens. This is decided
    // before anything is taken off the line, so indentation (a tab goes to the next multiple of four) comes before a quote marker.
    const moved = advance(line.body, chainState);
    const newly = opened(line.body, moved);
    const chain = [...chainState.slice(0, moved.held), ...newly.containers];
    chainState = chain;
    const leaf = line.body.slice(newly.pos);
    const leafIndent = indentColumns(leaf, newly.col);

    // Four columns of indentation inside the containers make code before anything else is looked at.
    if (wasBlank && leafIndent >= 4) {
      const end = indentedCodeEnd(i, chain);
      verbatim(raw(i, end));
      i = end + 1;
      continue;
    }

    // A fence or an HTML block, also right after container markers (`- ```js`), is code like any other and lasts as long as its containers.
    const fence = leafIndent < 4 ? isFenceOpen(leaf) : null;
    const leafHtml = leafIndent < 4 && !fence ? htmlStart(leaf, false) : null;
    if (fence || leafHtml) {
      const end = fence ? fenceEnd(i, fence, chain) : htmlEnd(i, leaf, leafHtml!, chain);
      verbatim(raw(i, end));
      i = end + 1;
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
        continue;
      }
    }

    if (isHr(rest)) {
      gap += line.body + line.eol;
      i++;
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
        continue;
      }
    }

    // Read on the leaf of the containers, so a definition after a list or quote marker or on a continuation line is one too.
    const definition = leafIndent < 4 && LINK_DEFINITION.test(leaf) ? definitionEnd(i, leaf, chain) : -1;
    if (definition >= 0) {
      verbatim(raw(i, definition));
      i = definition + 1;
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
    } else if (footnote) {
      kind = 'list_item';
      head = quote.prefix + footnote[0];
      firstText = rest.slice(footnote[0].length);
      markerWidth = footnote[0].length;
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
