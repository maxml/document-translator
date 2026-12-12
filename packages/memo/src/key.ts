import { createHash } from 'node:crypto';
import { MemoError } from './errors';

export const MEMO_KEY_SCHEMA_VERSION = 1;

export interface MemoRequest {
  engineId: string;
  imageDigest: string;
  modelVersion: string;
  source: string;
  target: string;
  format: string;
  glossary: string;
  text: string;
}

const isBoundary = (c: string): boolean => c === ' ' || c === '\t' || c === '\r' || c === '\n';

export function splitBoundary(text: string): { lead: string; core: string; trail: string } {
  let start = 0;
  let end = text.length;
  while (start < end && isBoundary(text.charAt(start))) {
    start += 1;
  }
  if (start === end) {
    return { lead: text, core: '', trail: '' };
  }
  while (end > start && isBoundary(text.charAt(end - 1))) {
    end -= 1;
  }
  return {
    lead: text.slice(0, start),
    core: text.slice(start, end),
    trail: text.slice(end),
  };
}

export function normalizeCore(core: string): string {
  return core.normalize('NFC').replace(/\r\n?/g, '\n');
}

export const REQUEST_FIELDS = [
  'engineId', 'imageDigest', 'modelVersion', 'source', 'target', 'format', 'glossary', 'text',
] as const;

type WellFormedCheck = { isWellFormed(): boolean };

/** Refuses a request whose field is not a well-formed string: an unpaired surrogate would collapse to U+FFFD in the key. */
export function assertWellFormedRequest(request: unknown): asserts request is MemoRequest {
  if (typeof request !== 'object' || request === null) {
    throw new MemoError('invalid_request', 'request must be an object');
  }
  for (const field of REQUEST_FIELDS) {
    const value = (request as Record<string, unknown>)[field];
    if (typeof value !== 'string') throw new MemoError('invalid_request', `request.${field} must be a string`);
    if (!(value as unknown as WellFormedCheck).isWellFormed()) {
      throw new MemoError('invalid_request', `request.${field} must be a well-formed string (no unpaired surrogate)`);
    }
  }
}

export function memoKey(
  request: MemoRequest,
  schemaVersion: number = MEMO_KEY_SCHEMA_VERSION,
): string {
  assertWellFormedRequest(request);
  const core = normalizeCore(splitBoundary(request.text).core);
  const coreHash = createHash('sha256').update(core, 'utf8').digest('hex');
  const fields = [
    String(schemaVersion),
    request.engineId,
    request.imageDigest,
    request.modelVersion,
    request.source,
    request.target,
    request.format,
    request.glossary,
    coreHash,
  ];
  const records: Buffer[] = [];
  for (const field of fields) {
    const bytes = Buffer.from(field, 'utf8');
    records.push(Buffer.from(`${bytes.length}:`, 'ascii'), bytes);
  }
  return createHash('sha256').update(Buffer.concat(records)).digest('hex');
}
