export type MarkerRead =
  | { kind: 'absent' }
  | { kind: 'unreadable' }
  | { kind: 'marker'; id: string; limit: string; reader: string };

const MARKER_KEYS = ['id', 'limit', 'reader'];
const PLANS_MODULE = '@document-translator/plans';
const PLANS_SRC_PREFIX = 'packages/plans/src/';
// The name is kept in a string so that this file is not itself taken for a marked file by the scan.
const MARKER_NAME = 'planLimitEnforcer';
const MARKER_IDENTIFIER = new RegExp(String.raw`(?<![\w$])${MARKER_NAME}(?![\w$])`);
const MARKER_DECLARATION = new RegExp(
  String.raw`(?<![\w$])export\s+const\s+${MARKER_NAME}\s*=\s*\{`,
);
const AS_CONST = /^\s*as\s+const(?![\w$])/;
const NAMED_IMPORT =
  /(?<![\w$])import\s+(?!type(?![\w$]))(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*(['"])/g;
const ERROR_BUILDERS = /(?<![\w$])(?:PLAN_ERROR_CODES|planErrorMessage|PlanLimitError)(?![\w$])/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function skipSpace(text: string, from: number): number {
  let pos = from;
  while (pos < text.length && /\s/.test(text.charAt(pos))) {
    pos += 1;
  }
  return pos;
}

function findClosingBrace(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

function parseProperties(
  source: string,
  code: string,
  open: number,
  close: number,
): Map<string, string> | null {
  const props = new Map<string, string>();
  const property = /(id|limit|reader)\s*:\s*(['"])/y;
  let pos = skipSpace(code, open + 1);
  while (pos < close) {
    property.lastIndex = pos;
    const match = property.exec(code);
    const key = match?.[1];
    const quote = match?.[2];
    if (key === undefined || quote === undefined || props.has(key)) {
      return null;
    }
    const start = property.lastIndex;
    const end = code.indexOf(quote, start);
    if (end === -1 || end >= close) {
      return null;
    }
    const value = source.slice(start, end);
    if (/[\\\r\n]/.test(value) || value.includes(quote)) {
      return null;
    }
    props.set(key, value);
    pos = skipSpace(code, end + 1);
    if (pos < close) {
      if (code[pos] !== ',') {
        return null;
      }
      pos = skipSpace(code, pos + 1);
    }
  }
  return MARKER_KEYS.every((key) => props.has(key)) && props.size === 3 ? props : null;
}

// Reads the plan limit enforcer marker from a file's source and its blanked code.
export function readMarker(source: string, code: string): MarkerRead {
  if (!MARKER_IDENTIFIER.test(code)) {
    return { kind: 'absent' };
  }
  const unreadable: MarkerRead = { kind: 'unreadable' };
  const declaration = MARKER_DECLARATION.exec(code);
  if (declaration === null) {
    return unreadable;
  }
  const open = declaration.index + declaration[0].length - 1;
  const close = findClosingBrace(code, open);
  if (close === -1 || !AS_CONST.test(code.slice(close + 1))) {
    return unreadable;
  }
  const props = parseProperties(source, code, open, close);
  const id = props?.get('id');
  const limit = props?.get('limit');
  const reader = props?.get('reader');
  if (id === undefined || limit === undefined || reader === undefined) {
    return unreadable;
  }
  return { kind: 'marker', id, limit, reader };
}

function hasLocalDeclaration(code: string, name: string): boolean {
  const patterns = [
    String.raw`(?<![\w$])function(?:\s*\*\s*|\s+)${name}(?![\w$])`,
    String.raw`(?<![\w$])(?:const|let|var)\s+${name}(?![\w$])`,
    String.raw`(?<![\w$.])${name}\s*\([^()]*\)\s*(?::\s*[\w$.<>\[\],|&\s'"]+)?\{`,
    String.raw`[{,]\s*${name}\s*:`,
  ];
  return patterns.some((pattern) => new RegExp(pattern).test(code));
}

function isImported(source: string, code: string, reader: string, file: string): boolean {
  const allowLocal = file.startsWith(PLANS_SRC_PREFIX);
  for (const match of code.matchAll(NAMED_IMPORT)) {
    const names = (match[1] ?? '').split(',').map((part) => part.trim());
    const quote = match[2];
    if (quote === undefined || !names.includes(reader)) {
      continue;
    }
    const start = match.index + match[0].length;
    const end = code.indexOf(quote, start);
    const moduleName = end === -1 ? '' : source.slice(start, end);
    if (moduleName === PLANS_MODULE || (allowLocal && moduleName === './limits')) {
      return true;
    }
  }
  return false;
}

// Tells whether a file calls the plans reader itself rather than a local lookalike.
export function readerIsCalled(
  source: string,
  code: string,
  reader: string,
  file: string,
): boolean {
  const name = escapeRegExp(reader);
  if (hasLocalDeclaration(code, name)) {
    return false;
  }
  const memberCall = new RegExp(String.raw`(?:\?\.|(?<![.?])\.)\s*${name}\s*\(`);
  if (memberCall.test(code)) {
    return true;
  }
  const bareCall = new RegExp(String.raw`(?<![\w$.])${name}\s*\(`);
  return bareCall.test(code) && isImported(source, code, reader, file);
}

// Tells whether code names one of the pieces used to build a limit error by hand.
export function mentionsLimitErrorBuilder(code: string): boolean {
  return ERROR_BUILDERS.test(code);
}
