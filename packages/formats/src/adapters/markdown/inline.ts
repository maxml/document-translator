import type { ProtectedSpan } from '@document-translator/document-model';

/** A reference label is at most 999 characters (CommonMark); the brackets make 1001. */
const MAX_LABEL = 1002;
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const TAG = /^\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?$/;
/** Punctuation that closes a sentence and does not belong to the URL before it, in Latin and in CJK scripts. */
const URL_TAIL = /[.,;:!?)\]'"*_、。！），：；？」』】〉》”’…]/;

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}_]/u.test(ch);
}

const isWs = (ch: string | undefined): boolean => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';

/**
 * Reads link targets of one text, in linear time however hostile the text is. A destination has no length limit
 * (a valid relative path must stay whole), so every question a candidate asks is answered from an index built once,
 * lazily, on the first candidate: the matching `)` of every `(` inside a run without whitespace, where a destination
 * stops when it starts at a given position, the next position that is not whitespace, and the positions of each
 * title delimiter that is not escaped. A candidate then costs a few lookups, not a scan of the text behind it.
 */
function linkReader(text: string) {
  const n = text.length;
  let matches: Int32Array | null = null;
  let stops: Int32Array | null = null;
  let nonWs: Int32Array | null = null;
  const delimiters = new Map<string, number[]>();

  const parenMatches = (): Int32Array => {
    if (matches) return matches;
    const found = new Int32Array(n).fill(-1);
    const stack: number[] = [];
    for (let i = 0; i < n; i++) {
      const ch = text[i];
      if (ch === '\\') i++;
      else if (isWs(ch)) stack.length = 0;
      else if (ch === '(') stack.push(i);
      else if (ch === ')' && stack.length > 0) found[stack.pop()!] = i;
    }
    matches = found;
    return found;
  };
  /** stops[j]: where a bare destination that starts at j ends (at whitespace or an unbalanced `)`), or -1 when a `(` in it never closes. */
  const destinationStops = (): Int32Array => {
    if (stops) return stops;
    const close = parenMatches();
    const out = new Int32Array(n + 2);
    out[n] = n;
    out[n + 1] = n + 1;
    for (let j = n - 1; j >= 0; j--) {
      const ch = text[j]!;
      if (ch === '\\') out[j] = out[j + 2]!;
      else if (isWs(ch) || ch === ')') out[j] = j;
      else if (ch === '(') out[j] = close[j]! < 0 ? -1 : out[close[j]! + 1]!;
      else out[j] = out[j + 1]!;
    }
    stops = out;
    return out;
  };
  const skipWs = (from: number): number => {
    if (from >= n) return from;
    if (!nonWs) {
      nonWs = new Int32Array(n + 1);
      nonWs[n] = n;
      for (let j = n - 1; j >= 0; j--) nonWs[j] = isWs(text[j]) ? nonWs[j + 1]! : j;
    }
    return nonWs[from]!;
  };
  /** The first `delimiter` at or after `from` that no backslash escapes, or -1. */
  const nextDelimiter = (delimiter: string, from: number): number => {
    let at = delimiters.get(delimiter);
    if (!at) {
      at = [];
      for (let i = 0; i < n; i++) {
        if (text[i] === '\\') i++;
        else if (text[i] === delimiter) at.push(i);
      }
      delimiters.set(delimiter, at);
    }
    let low = 0;
    let high = at.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (at[mid]! < from) low = mid + 1;
      else high = mid;
    }
    return low < at.length ? at[low]! : -1;
  };
  /** End (exclusive) of the link target `( destination "title" )` whose `(` is at `open`, or -1 when it is not one. */
  return function targetEnd(open: number): number {
    let j = skipWs(open + 1);
    if (text[j] === '<') {
      let k = j + 1;
      while (k < n && text[k] !== '>' && text[k] !== '\n' && text[k] !== '<') k += text[k] === '\\' ? 2 : 1;
      if (text[k] !== '>') return -1;
      j = k + 1;
    } else {
      j = destinationStops()[Math.min(j, n + 1)]!;
      if (j < 0) return -1;
    }
    const afterDestination = skipWs(j);
    if (text[afterDestination] === ')') return afterDestination + 1;
    if (afterDestination === j) return -1;
    const opener = text[afterDestination];
    if (opener !== '"' && opener !== "'" && opener !== '(') return -1;
    const closer = nextDelimiter(opener === '(' ? ')' : opener, afterDestination + 1);
    if (closer === -1) return -1;
    const end = skipWs(closer + 1);
    return text[end] === ')' ? end + 1 : -1;
  };
}

/**
 * The stretches of a block's text a translation must carry over unchanged: inline code, link and image targets
 * (the `](target)` after the link text, so the text itself stays translatable), reference labels, autolinks,
 * bare URLs, inline HTML tags and footnote references. One left-to-right pass; every search is indexed or
 * remembered, so a hostile text of many links, brackets or backticks stays linear.
 */
export function protectedSpansOf(text: string): ProtectedSpan[] {
  const spans: ProtectedSpan[] = [];
  const failedRun = new Set<number>();
  let commentMissing = false;
  let reader: ((open: number) => number) | undefined;
  /** Position of the next `>` found so far; -1 when there is none (so none later either). */
  let greater = -2;
  /** Position of the next `]` found so far, under the same rule. */
  let bracket = -2;
  const nextBracket = (from: number): number => {
    if (bracket !== -1 && bracket < from) bracket = text.indexOf(']', from);
    return bracket;
  };
  const add = (start: number, end: number): void => {
    if (end > start) spans.push({ start, end });
  };
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i]!;
    if (ch === '\\') {
      i += 2;
    } else if (ch === '`') {
      let run = 1;
      while (text[i + run] === '`') run++;
      let found = -1;
      if (!failedRun.has(run)) {
        let from = i + run;
        while (from < n) {
          const at = text.indexOf('`', from);
          if (at === -1) break;
          let len = 1;
          while (text[at + len] === '`') len++;
          if (len === run) {
            found = at + len;
            break;
          }
          from = at + len;
        }
        if (found === -1) failedRun.add(run);
      }
      if (found === -1) {
        i += run;
      } else {
        add(i, found);
        i = found;
      }
    } else if (ch === '<') {
      let end = -1;
      if (text.startsWith('<!--', i)) {
        if (!commentMissing) {
          const at = text.indexOf('-->', i + 4);
          if (at === -1) commentMissing = true;
          else end = at + 3;
        }
      } else {
        // The next `>` is remembered, so a text of many `<` and one far `>` is not searched again each time. No length
        // limit: the text between has no `<`, so the stretches tried never overlap.
        if (greater !== -1 && greater < i + 1) greater = text.indexOf('>', i + 1);
        const close = greater;
        const next = text.indexOf('<', i + 1);
        if (close !== -1 && (next === -1 || next > close)) {
          const inner = text.slice(i + 1, close);
          if (SCHEME.test(inner) && !/\s/.test(inner)) end = close + 1;
          else if (/^[^\s<>@]+@[^\s<>]+$/.test(inner)) end = close + 1;
          else if (TAG.test(inner)) end = close + 1;
        }
      }
      if (end === -1) i += 1;
      else {
        add(i, end);
        i = end;
      }
    } else if (ch === ']' && text[i + 1] === '(') {
      reader ??= linkReader(text);
      const end = reader(i + 1);
      if (end === -1) i += 1;
      else {
        add(i, end);
        i = end;
      }
    } else if (ch === ']' && text[i + 1] === '[') {
      const close = nextBracket(i + 2);
      if (close !== -1 && close - i < MAX_LABEL && !text.slice(i + 2, close).includes('[')) {
        add(i, close + 1);
        i = close + 1;
      } else i += 1;
    } else if (ch === '[' && text[i + 1] === '^') {
      const close = nextBracket(i + 2);
      if (close !== -1 && close - i < 100 && !/\s/.test(text.slice(i + 2, close))) {
        add(i, close + 1);
        i = close + 1;
      } else i += 1;
    } else if ((ch === 'h' || ch === 'H') && /^https?:\/\//i.test(text.slice(i, i + 8)) && !isWordChar(text[i - 1])) {
      let end = i + 7;
      while (end < n && !/[\s<>]/.test(text[end]!)) end++;
      while (end > i + 8 && URL_TAIL.test(text[end - 1]!)) end--;
      add(i, end);
      i = end;
    } else {
      i += 1;
    }
  }
  return spans;
}
