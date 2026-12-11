import { promises as fs } from 'node:fs';
import * as path from 'node:path';

export type ExpectedEnforcer = {
  id: string;
  ticket: string;
  limit: string;
  reader: 'limitsFor' | 'limitsOfJob';
};

export const EXPECTED_ENFORCERS: ReadonlyArray<ExpectedEnforcer> = [
  { id: 'http-edge-length', ticket: 'DT-055', limit: 'pdf_bytes', reader: 'limitsFor' },
  { id: 'release-gate', ticket: 'DT-045', limit: 'pdf_bytes', reader: 'limitsFor' },
  { id: 'submit-translation', ticket: 'DT-045', limit: 'translations_at_once', reader: 'limitsFor' },
  { id: 'page-check', ticket: 'DT-054', limit: 'pdf_pages', reader: 'limitsOfJob' },
  { id: 'admit-job', ticket: 'DT-078', limit: 'translations_at_once', reader: 'limitsFor' },
];

export type SurfaceResult = {
  found: Array<{ id: string; file: string }>;
  pending: Array<{ id: string; ticket: string }>;
  failures: Array<{ code: string; id?: string; file?: string }>;
};

const LIMIT_ERROR_CODES = ['pdf_size_limit', 'text_size_limit', 'pdf_pages_limit', 'translations_at_once_limit'];
const MARKER_PATTERN =
  /(?<![\w$])export\s+const\s+planLimitEnforcer\s*=\s*\{\s*id\s*:\s*'([^']+)'\s*,\s*limit\s*:\s*'[^']+'\s*,\s*reader\s*:\s*'([^']+)'\s*\}\s*as\s+const\s*;?/;
const SKIPPED_DIRECTORIES = new Set(['node_modules', 'dist', 'testing']);
const CONFIG_SLICE_FILES = [
  'packages/config/src/slices/intake.ts',
  'packages/config/src/slices/edge.ts',
  'packages/config/src/slices/sandbox.ts',
] as const;
const DECLARATION_NAME_PATTERN = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g;
const KEY_NAME_PATTERN = /(?<![\w$])([A-Za-z_$][\w$]*)\s*:/g;
const CAP_NAME_PATTERN = /BYTES|PAGES|SIZE|AT_ONCE/;

type Mode =
  | 'code'
  | 'single'
  | 'double'
  | 'template'
  | 'line-comment'
  | 'block-comment';
type TemplateState = {
  inExpression: boolean;
  braceDepth: number;
  chunk: string;
};

// Masks comments and string text while preserving template expressions; regular-expression literals are not handled.
function blank(source: string): { code: string; strings: string[] } {
  const output = source.split('');
  const strings: string[] = [];
  const templates: TemplateState[] = [];
  let mode: Mode = 'code';
  let stringChunk = '';
  let index = 0;

  const mask = (at: number): void => {
    const character = source[at];
    output[at] = character === '\n' || character === '\r' ? character : ' ';
  };

  while (index < source.length) {
    const character = source[index]!;

    if (mode === 'line-comment') {
      if (character === '\n' || character === '\r') {
        mode = 'code';
        index += 1;
        continue;
      }
      mask(index);
      index += 1;
      continue;
    }

    if (mode === 'block-comment') {
      if (character === '*' && source[index + 1] === '/') {
        mask(index);
        mask(index + 1);
        index += 2;
        mode = 'code';
        continue;
      }
      mask(index);
      index += 1;
      continue;
    }

    if (mode === 'single' || mode === 'double') {
      const quote = mode === 'single' ? "'" : '"';
      if (character === '\\') {
        stringChunk += character;
        mask(index);
        const next = source[index + 1];
        if (next !== undefined) {
          stringChunk += next;
          mask(index + 1);
          index += 2;
        } else {
          index += 1;
        }
        continue;
      }
      if (character === quote) {
        strings.push(stringChunk);
        stringChunk = '';
        mode = 'code';
        index += 1;
        continue;
      }
      stringChunk += character;
      mask(index);
      index += 1;
      continue;
    }

    if (mode === 'template') {
      const template = templates[templates.length - 1];
      if (template === undefined) {
        mode = 'code';
        continue;
      }
      if (character === '\\') {
        template.chunk += character;
        mask(index);
        const next = source[index + 1];
        if (next !== undefined) {
          template.chunk += next;
          mask(index + 1);
          index += 2;
        } else {
          index += 1;
        }
        continue;
      }
      if (character === '`') {
        strings.push(template.chunk);
        templates.pop();
        mode = 'code';
        index += 1;
        continue;
      }
      if (character === '$' && source[index + 1] === '{') {
        strings.push(template.chunk);
        template.chunk = '';
        template.inExpression = true;
        template.braceDepth = 1;
        mode = 'code';
        index += 2;
        continue;
      }
      template.chunk += character;
      mask(index);
      index += 1;
      continue;
    }

    const template = templates[templates.length - 1];
    if (template?.inExpression === true) {
      if (character === '{') {
        template.braceDepth += 1;
        index += 1;
        continue;
      }
      if (character === '}') {
        template.braceDepth -= 1;
        index += 1;
        if (template.braceDepth === 0) {
          template.inExpression = false;
          template.chunk = '';
          mode = 'template';
        }
        continue;
      }
    }

    if (character === '/' && source[index + 1] === '/') {
      mask(index);
      mask(index + 1);
      mode = 'line-comment';
      index += 2;
      continue;
    }
    if (character === '/' && source[index + 1] === '*') {
      mask(index);
      mask(index + 1);
      mode = 'block-comment';
      index += 2;
      continue;
    }
    if (character === "'" || character === '"') {
      mode = character === "'" ? 'single' : 'double';
      stringChunk = '';
      index += 1;
      continue;
    }
    if (character === '`') {
      templates.push({
        inExpression: false,
        braceDepth: 0,
        chunk: '',
      });
      mode = 'template';
      index += 1;
      continue;
    }
    index += 1;
  }

  return { code: output.join(''), strings };
}

async function readText(file: string): Promise<string | undefined> {
  try {
    return await fs.readFile(file, 'utf8');
  } catch {
    return undefined;
  }
}

function isSourceFile(name: string): boolean {
  return (
    name.endsWith('.ts') &&
    !name.endsWith('.d.ts') &&
    !name.endsWith('.spec.ts') &&
    !name.endsWith('.test.ts') &&
    name !== 'test-helpers.ts'
  );
}

async function collectSourceFiles(directory: string, files: string[]): Promise<void> {
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => undefined);
  if (entries === undefined) {
    return;
  }
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (SKIPPED_DIRECTORIES.has(entry.name) || entry.name.startsWith('.')) {
        continue;
      }
      await collectSourceFiles(fullPath, files);
      continue;
    }
    if (entry.isFile() && isSourceFile(entry.name)) {
      files.push(fullPath);
    }
  }
}

function relativeFile(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join('/');
}

function hasReaderCall(code: string, reader: string): boolean {
  const escaped = reader.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\w$])${escaped}\\s*\\(`).test(code);
}

function sliceExportsCap(code: string): boolean {
  const names = new Set<string>();
  for (const pattern of [DECLARATION_NAME_PATTERN, KEY_NAME_PATTERN]) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(code)) !== null) {
      const name = match[1];
      if (name !== undefined) {
        names.add(name);
      }
    }
  }

  for (const name of names) {
    if (name === 'PAGE_CEILING' || name === 'TEXT_FILE_CEILING_BYTES') {
      continue;
    }
    if (CAP_NAME_PATTERN.test(name)) {
      return true;
    }
  }
  return false;
}

async function isFile(file: string): Promise<boolean> {
  try {
    return (await fs.stat(file)).isFile();
  } catch {
    return false;
  }
}

// Audits declared plan-limit enforcers and configuration caps from source text.
export async function checkPlanLimitSurface(options: {
  root: string;
  expected?: ExpectedEnforcer[];
}): Promise<SurfaceResult> {
  const root = path.resolve(options.root);
  const expected = options.expected ?? EXPECTED_ENFORCERS;
  const result: SurfaceResult = {
    found: [],
    pending: [],
    failures: [],
  };
  const sourceFiles: string[] = [];
  const markedIds = new Set<string>();

  for (const directory of ['apps', 'packages']) {
    await collectSourceFiles(path.join(root, directory), sourceFiles);
  }
  sourceFiles.sort();

  for (const absoluteFile of sourceFiles) {
    const source = await readText(absoluteFile);
    if (source === undefined || !source.includes('planLimitEnforcer')) {
      continue;
    }
    const match = MARKER_PATTERN.exec(source);
    if (match === null) {
      continue;
    }
    const { code, strings } = blank(source);
    if (code.slice(match.index, match.index + 6) !== 'export') {
      continue;
    }
    const id = match[1];
    const reader = match[2];
    if (id === undefined || reader === undefined) {
      continue;
    }
    const file = relativeFile(root, absoluteFile);
    result.found.push({ id, file });
    markedIds.add(id);

    if (!hasReaderCall(code, reader)) {
      result.failures.push({ code: 'reader_not_called', id, file });
    }
    const expectedForId = expected.find((item) => item.id === id);
    if (expectedForId !== undefined && expectedForId.reader !== reader) {
      result.failures.push({ code: 'wrong_reader', id, file });
    }
    if (strings.some((text) => LIMIT_ERROR_CODES.some((errorCode) => text.includes(errorCode)))) {
      result.failures.push({ code: 'limit_error_not_from_limit_refusal', id, file });
    }
  }

  for (const item of expected) {
    if (markedIds.has(item.id)) {
      continue;
    }
    if (await isFile(path.join(root, 'docs', 'decisions', `${item.ticket}.md`))) {
      result.failures.push({ code: 'expected_enforcer_missing', id: item.id });
    } else {
      result.pending.push({ id: item.id, ticket: item.ticket });
    }
  }

  for (const file of CONFIG_SLICE_FILES) {
    const source = await readText(path.join(root, file));
    if (source === undefined) {
      continue;
    }
    if (sliceExportsCap(blank(source).code)) {
      result.failures.push({ code: 'slice_exports_cap', file });
    }
  }

  return result;
}
