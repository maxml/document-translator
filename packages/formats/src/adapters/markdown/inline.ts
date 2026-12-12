import type { ProtectedSpan } from '@document-translator/document-model';

/** A reference label is at most 999 characters (CommonMark); the brackets make 1001. */
const MAX_LABEL = 1002;
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const TAG = /^\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?$/;

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}_]/u.test(ch);
}

const isWs = (ch: string | undefined): boolean => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';

/**
 * Reads link destinations of one text. A destination has no length limit (a valid relative path must stay whole),
 * so the work is kept linear differently: the matching `)` of every `(` inside a run without whitespace is found
 * once, and a destination skips a whole balanced group in one step.
 */
function linkReader(text: string) {
  const n = text.length;
  let matches: Int32Array | null = null;
  const titleMissing = new Set<string>();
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
  const skipWs = (from: number): number => {
    let at = from;
    while (isWs(text[at])) at++;
    return at;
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
      while (j < n) {
        const ch = text[j]!;
        if (ch === '\\') j += 2;
        else if (isWs(ch) || ch === ')') break;
        else if (ch === '(') {
          const close = parenMatches()[j]!;
          if (close < 0) return -1;
          j = close + 1;
        } else j++;
      }
    }
    const afterDestination = skipWs(j);
    if (text[afterDestination] === ')') return afterDestination + 1;
    if (afterDestination === j) return -1;
    const opener = text[afterDestination];
    if (opener !== '"' && opener !== "'" && opener !== '(') return -1;
    const closer = opener === '(' ? ')' : opener;
    if (titleMissing.has(closer)) return -1;
    let k = afterDestination + 1;
    while (k < n && text[k] !== closer) k += text[k] === '\\' ? 2 : 1;
    if (k >= n) {
      titleMissing.add(closer);
      return -1;
    }
    const end = skipWs(k + 1);
    return text[end] === ')' ? end + 1 : -1;
  };
}

/**
 * The stretches of a block's text a translation must carry over unchanged: inline code, link and image targets
 * (the `](target)` after the link text, so the text itself stays translatable), reference labels, autolinks,
 * bare URLs, inline HTML tags and footnote references. One left-to-right pass; every search is bounded or
 * remembered, so a hostile text of many links or backticks stays linear.
 */
export function protectedSpansOf(text: string): ProtectedSpan[] {
  const spans: ProtectedSpan[] = [];
  const failedRun = new Set<number>();
  let commentMissing = false;
  let reader: ((open: number) => number) | undefined;
  /** Position of the next `>` found so far; -1 when there is none (so none later either). */
  let greater = -2;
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
      const close = text.indexOf(']', i + 2);
      if (close !== -1 && close - i < MAX_LABEL && !text.slice(i + 2, close).includes('[')) {
        add(i, close + 1);
        i = close + 1;
      } else i += 1;
    } else if (ch === '[' && text[i + 1] === '^') {
      const close = text.indexOf(']', i + 2);
      if (close !== -1 && close - i < 100 && !/\s/.test(text.slice(i + 2, close))) {
        add(i, close + 1);
        i = close + 1;
      } else i += 1;
    } else if ((ch === 'h' || ch === 'H') && /^https?:\/\//i.test(text.slice(i, i + 8)) && !isWordChar(text[i - 1])) {
      let end = i + 7;
      while (end < n && !/[\s<>]/.test(text[end]!)) end++;
      while (end > i + 8 && /[.,;:!?)\]'"*_]/.test(text[end - 1]!)) end--;
      add(i, end);
      i = end;
    } else {
      i += 1;
    }
  }
  return spans;
}
