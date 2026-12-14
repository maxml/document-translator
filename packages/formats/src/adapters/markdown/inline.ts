import type { ProtectedSpan } from '@document-translator/document-model';

const MAX_TARGET = 400;
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const TAG = /^\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?$/;

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}_]/u.test(ch);
}

/** End (exclusive) of the balanced `( ... )` that starts at `open`, or -1. Bounded so unmatched input stays linear. */
function closingParen(text: string, open: number): number {
  let depth = 0;
  const limit = Math.min(text.length, open + MAX_TARGET);
  for (let i = open; i < limit; i++) {
    const ch = text[i];
    if (ch === '\\') i++;
    else if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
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
        const close = text.indexOf('>', i + 1);
        const next = text.indexOf('<', i + 1);
        if (close !== -1 && (next === -1 || next > close) && close - i < MAX_TARGET) {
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
      const end = closingParen(text, i + 1);
      if (end === -1) i += 1;
      else {
        add(i, end);
        i = end;
      }
    } else if (ch === ']' && text[i + 1] === '[') {
      const close = text.indexOf(']', i + 2);
      if (close !== -1 && close - i < MAX_TARGET && !text.slice(i + 2, close).includes('[')) {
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
