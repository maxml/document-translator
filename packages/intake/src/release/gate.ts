import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { Document } from '@document-translator/document-model';
import { FormatError, registry } from '@document-translator/formats';
import { limitRefusal } from '@document-translator/plans';
import type { AccountLimits, Plans } from '@document-translator/plans';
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

/**
 * The plan's size limit for this file, checked against the limits snapshot the job is admitted under (the one written
 * to job_limits), so a job never exceeds the limit it records. Called by submission inside the admission transaction;
 * a replay of an accepted request does not reach it.
 */
export function assertWithinPlan(released: ReleasedFile, limits: AccountLimits): void {
  assertSizeWithinPlan(released.size, released.formatId, limits);
}

function assertSizeWithinPlan(size: number, formatId: string, limits: AccountLimits): void {
  const isPdf = formatId === 'pdf';
  const sizeLimit = isPdf ? limits.maxPdfBytes : limits.maxTextBytes;
  if (size > sizeLimit) {
    throw limitRefusal(isPdf ? 'pdf_bytes' : 'text_bytes', limits);
  }
}

/**
 * The same check against the account's current plan, read through limitsFor. Submission runs it before any byte is
 * stored, so a new request that cannot fit is refused early; the check inside the admission transaction decides.
 */
export async function checkPlanSize(
  plans: Pick<Plans, 'limitsFor'>,
  accountId: string,
  released: ReleasedFile,
): Promise<void> {
  assertWithinPlan(released, await plans.limitsFor(accountId));
}

export interface GateInput {
  stream: Readable;
  declaredName: string;
  declaredType?: string;
}

export interface GateDeps {
  /** The size no plan may pass. The gate stops reading a stream one byte past it. */
  ceilingBytes: number;
  /** The account's plan, read through limitsFor: the size is checked against it before any parser runs. */
  plans: Pick<Plans, 'limitsFor'>;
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

/** Reads the upload within the server ceiling; it must have a name and at least one byte. */
export async function readUpload(deps: Pick<GateDeps, 'ceilingBytes'>, input: GateInput): Promise<Buffer> {
  if (typeof input.declaredName !== 'string' || input.declaredName.length === 0) {
    throw new IntakeError('invalid_intake_request', 'The file name is missing.');
  }
  const read = await readCapped(input.stream, deps.ceilingBytes);
  if (read === 'too_large') {
    // Past the server ceiling no plan applies; under it the plan's own size refusal applies in releaseBytes.
    throw new IntakeError('file_too_large');
  }
  if (read.length === 0) {
    throw new IntakeError('empty_file');
  }
  return read;
}

export function contentSha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export async function releaseFile(deps: GateDeps, accountId: string, input: GateInput): Promise<ReleasedFile> {
  return releaseBytes(deps, accountId, input, await readUpload(deps, input));
}

/** Plan size check on the byte count, then detection and parsing: the only construction of a ReleasedFile. */
export async function releaseBytes(
  deps: Pick<GateDeps, 'plans'>,
  accountId: string,
  input: GateInput,
  read: Buffer,
): Promise<ReleasedFile> {
  const probe = { bytes: read, name: input.declaredName, ...(input.declaredType ? { mimeType: input.declaredType } : {}) };
  const adapter = registry.detect(probe);
  if (adapter === undefined) {
    throw new FormatError('unsupported_type', `Accepted types: ${registry.ids().join(', ')}.`);
  }
  // The plan's size limit is decided on the streamed byte count, before the adapter reads a byte of content, so an
  // oversized file is refused with the size code and no over-plan ReleasedFile can exist.
  assertSizeWithinPlan(read.length, adapter.id, await deps.plans.limitsFor(accountId));
  const document = adapter.toDocument(probe);
  return new ReleasedFile(BUILD_TOKEN, {
    bytes: read,
    name: input.declaredName,
    formatId: adapter.id,
    sha256: contentSha256(read),
    document,
  });
}
