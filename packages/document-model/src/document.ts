import { DocumentModelError } from './errors';
import { assertDense, freezeJson, setOwn } from './json';
import type { JsonValue } from './json';

export const BLOCK_KINDS = ['heading', 'paragraph', 'list_item', 'table_cell', 'code', 'caption_segment', 'other'] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

/** Kinds whose text is never offered for translation. */
export const UNTRANSLATABLE_KINDS: readonly BlockKind[] = ['code'];

export interface Timing {
  readonly startMs: number;
  readonly endMs: number;
}

/** A stretch of a block's text the translation must carry over unchanged (inline code, a link target). UTF-16 offsets, end exclusive. */
export interface ProtectedSpan {
  readonly start: number;
  readonly end: number;
}

export interface DocumentMeta {
  /** The format the adapter read, for example `markdown`. */
  readonly format: string;
  readonly sourceLanguage?: string;
  readonly title?: string;
  /** Opaque to everything except the adapter that wrote it (for example the parts of the file that hold no block). */
  readonly adapter?: JsonValue;
}

export interface Block {
  /** Content derived, see deriveBlockId. Unique in the document. */
  readonly id: string;
  readonly kind: BlockKind;
  /** The source text. Never changed after construction. */
  readonly text: string;
  readonly timing?: Timing;
  /** Opaque to everything except the adapter that produced it: where a translation is written back. */
  readonly locator: JsonValue;
  readonly protectedSpans: readonly ProtectedSpan[];
  /** Set by the constructor from the kind; code blocks are not translatable. */
  readonly translatable: boolean;
  /** Target language -> translated text. Only translatable blocks hold any. */
  readonly translations: Readonly<Record<string, string>>;
}

/** What an adapter hands to createDocument for one block. */
export interface BlockInput {
  id: string;
  kind: string;
  text: string;
  timing?: Timing;
  locator: unknown;
  protectedSpans?: readonly ProtectedSpan[];
  translations?: Readonly<Record<string, string>>;
}

export interface DocumentInput {
  meta: DocumentMeta;
  blocks: readonly BlockInput[];
}

const TOKEN = Symbol('document-model.construct');

/** A valid, immutable document. The only way to get one is createDocument (or fromJSON / fromRows, which call it). */
export class Document {
  readonly meta: DocumentMeta;
  readonly blocks: readonly Block[];
  private readonly byId: ReadonlyMap<string, Block>;

  /** @internal use createDocument */
  constructor(token: symbol, meta: DocumentMeta, blocks: readonly Block[]) {
    if (token !== TOKEN) throw new DocumentModelError('invalid_document', 'use createDocument');
    this.meta = meta;
    this.blocks = blocks;
    this.byId = new Map(blocks.map((b) => [b.id, b]));
    Object.freeze(this);
  }

  /** The block with this id, or undefined. */
  block(id: string): Block | undefined {
    return this.byId.get(id);
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function buildMeta(meta: unknown): DocumentMeta {
  if (!isObject(meta)) throw new DocumentModelError('invalid_meta');
  const { format, sourceLanguage, title, adapter } = meta;
  if (typeof format !== 'string' || format === '') throw new DocumentModelError('invalid_meta', 'format');
  if (sourceLanguage !== undefined && (typeof sourceLanguage !== 'string' || sourceLanguage === '')) {
    throw new DocumentModelError('invalid_meta', 'sourceLanguage');
  }
  if (title !== undefined && typeof title !== 'string') throw new DocumentModelError('invalid_meta', 'title');
  const out: { -readonly [K in keyof DocumentMeta]: DocumentMeta[K] } = { format };
  if (sourceLanguage !== undefined) out.sourceLanguage = sourceLanguage;
  if (title !== undefined) out.title = title;
  if (adapter !== undefined) out.adapter = freezeJson(adapter);
  return Object.freeze(out);
}

function buildTiming(timing: unknown): Timing {
  if (!isObject(timing)) throw new DocumentModelError('invalid_timing');
  const { startMs, endMs } = timing;
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs)) throw new DocumentModelError('invalid_timing');
  const start = startMs as number;
  const end = endMs as number;
  if (start < 0 || end < start) throw new DocumentModelError('invalid_timing', `${start}..${end}`);
  return Object.freeze({ startMs: start, endMs: end });
}

function buildSpans(spans: unknown, textLength: number): readonly ProtectedSpan[] {
  if (spans === undefined) return Object.freeze([]);
  if (!Array.isArray(spans)) throw new DocumentModelError('invalid_span');
  assertDense(spans, 'invalid_span');
  let previousEnd = 0;
  const out = spans.map((span: unknown) => {
    if (!isObject(span) || !Number.isSafeInteger(span.start) || !Number.isSafeInteger(span.end)) {
      throw new DocumentModelError('invalid_span');
    }
    const start = span.start as number;
    const end = span.end as number;
    if (start < previousEnd || end <= start || end > textLength) throw new DocumentModelError('invalid_span', `${start}..${end}`);
    previousEnd = end;
    return Object.freeze({ start, end });
  });
  return Object.freeze(out);
}

export function isBlockKind(kind: unknown): kind is BlockKind {
  return typeof kind === 'string' && (BLOCK_KINDS as readonly string[]).includes(kind);
}

export function isTranslatableKind(kind: BlockKind): boolean {
  return !UNTRANSLATABLE_KINDS.includes(kind);
}

export function validLanguage(language: unknown): language is string {
  return typeof language === 'string' && language !== '';
}

function buildTranslations(translations: unknown, translatable: boolean): Readonly<Record<string, string>> {
  if (translations === undefined) return Object.freeze({});
  if (!isObject(translations)) throw new DocumentModelError('invalid_translation');
  const keys = Object.keys(translations);
  if (keys.length > 0 && !translatable) throw new DocumentModelError('not_translatable');
  const out: Record<string, string> = {};
  for (const key of keys) {
    if (!validLanguage(key)) throw new DocumentModelError('invalid_language');
    const value = translations[key];
    if (typeof value !== 'string') throw new DocumentModelError('invalid_translation', key);
    setOwn(out, key, value);
  }
  return Object.freeze(out);
}

function buildBlock(input: unknown): Block {
  if (!isObject(input)) throw new DocumentModelError('invalid_block');
  const { id, kind, text, timing, locator, protectedSpans, translations } = input;
  if (typeof id !== 'string' || id === '' || typeof text !== 'string') throw new DocumentModelError('invalid_block');
  if (!isBlockKind(kind)) throw new DocumentModelError('unknown_block_kind', String(kind));
  if (locator === undefined || locator === null) throw new DocumentModelError('missing_locator', id);
  const translatable = isTranslatableKind(kind);
  const block: { -readonly [K in keyof Block]: Block[K] } = {
    id,
    kind,
    text,
    locator: freezeJson(locator),
    protectedSpans: buildSpans(protectedSpans, text.length),
    translatable,
    translations: buildTranslations(translations, translatable),
  };
  if (timing !== undefined) block.timing = buildTiming(timing);
  return Object.freeze(block);
}

/** Validates and builds a document. Throws DocumentModelError; nothing invalid gets through. */
export function createDocument(input: DocumentInput): Document {
  if (!isObject(input) || !Array.isArray(input.blocks)) throw new DocumentModelError('invalid_document');
  const meta = buildMeta(input.meta);
  assertDense(input.blocks, 'invalid_block');
  const blocks: Block[] = [];
  const seen = new Set<string>();
  let lastStart = -1;
  for (const raw of input.blocks) {
    const block = buildBlock(raw);
    if (seen.has(block.id)) throw new DocumentModelError('duplicate_block_id', block.id);
    seen.add(block.id);
    if (block.timing) {
      if (block.timing.startMs < lastStart) throw new DocumentModelError('timing_out_of_order', block.id);
      lastStart = block.timing.startMs;
    }
    blocks.push(block);
  }
  return new Document(TOKEN, meta, Object.freeze(blocks));
}
