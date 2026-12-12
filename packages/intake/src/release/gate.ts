import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { Document } from '@document-translator/document-model';
import { FormatError, registry } from '@document-translator/formats';
import { limitRefusal } from '@document-translator/plans';
import type { Plans } from '@document-translator/plans';
import { IntakeError } from '../errors';

// The release gate is the only place that builds a ReleasedFile. It names the plan limit it enforces
// and reads that limit through limitsFor of the plans package.
export const planLimitEnforcer = {
  id: 'release-gate',
  limit: 'pdf_bytes',
  reader: 'limitsFor',
} as const;

const BUILD_TOKEN: unique symbol = Symbol('released-file');

/** A file that passed the gate: not empty, within the plan's size limit, of a known type, and read into a Document. */
export class ReleasedFile {
  readonly bytes: Buffer;
  readonly name: string;
  readonly formatId: string;
  readonly sha256: string;
  readonly document: Document;

  constructor(
    token: typeof BUILD_TOKEN,
    parts: { bytes: Buffer; name: string; formatId: string; sha256: string; document: Document },
  ) {
    if (token !== BUILD_TOKEN) {
      throw new TypeError('ReleasedFile is built only by the release gate');
    }
    this.bytes = parts.bytes;
    this.name = parts.name;
    this.formatId = parts.formatId;
    this.sha256 = parts.sha256;
    this.document = parts.document;
    Object.freeze(this);
  }

  get size(): number {
    return this.bytes.length;
  }
}

export interface GateInput {
  stream: Readable;
  declaredName: string;
  declaredType?: string;
}

export interface GateDeps {
  plans: Pick<Plans, 'limitsFor'>;
  /** The size no plan may pass. The gate stops reading a stream one byte past it. */
  ceilingBytes: number;
}

// Reads the stream and stops one byte past the limit, so a huge body is never held in memory.
async function readCapped(stream: Readable, limit: number): Promise<Buffer | 'too_large'> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    total += buffer.length;
    if (total > limit) {
      stream.destroy();
      return 'too_large';
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, total);
}

export async function releaseFile(deps: GateDeps, accountId: string, input: GateInput): Promise<ReleasedFile> {
  if (typeof input.declaredName !== 'string' || input.declaredName.length === 0) {
    throw new IntakeError('invalid_intake_request', 'The file name is missing.');
  }
  const limits = await deps.plans.limitsFor(accountId);
  const read = await readCapped(input.stream, deps.ceilingBytes);
  if (read === 'too_large') {
    // Past the server ceiling no plan applies; under it the plan's own size refusal applies below.
    throw new IntakeError('file_too_large');
  }
  if (read.length === 0) {
    throw new IntakeError('empty_file');
  }
  const probe = { bytes: read, name: input.declaredName, ...(input.declaredType ? { mimeType: input.declaredType } : {}) };
  const adapter = registry.detect(probe);
  if (adapter === undefined) {
    throw new FormatError('unsupported_type', `Accepted types: ${registry.ids().join(', ')}.`);
  }
  const isPdf = adapter.id === 'pdf';
  const sizeLimit = isPdf ? limits.maxPdfBytes : limits.maxTextBytes;
  if (read.length > sizeLimit) {
    throw limitRefusal(isPdf ? 'pdf_bytes' : 'text_bytes', limits);
  }
  const document = adapter.toDocument(probe);
  return new ReleasedFile(BUILD_TOKEN, {
    bytes: read,
    name: input.declaredName,
    formatId: adapter.id,
    sha256: createHash('sha256').update(read).digest('hex'),
    document,
  });
}
