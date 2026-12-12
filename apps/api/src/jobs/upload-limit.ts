import { Transform, type TransformCallback } from 'node:stream';
import { ProblemError } from '../problem';

/** The most the API reads from one upload; plan limits are the intake's rule and lower than this. */
export function uploadCeilingBytes(env: Record<string, string | undefined> = process.env): number {
  const raw = Number(env.UPLOAD_MAX_BYTES);
  return Number.isSafeInteger(raw) && raw > 0 ? raw : 27 * 1024 * 1024;
}

/** The part of a multipart file stream the boundary reads: the parser sets `truncated` when it cut the file at its cap. */
export interface TruncationSignal {
  truncated?: boolean;
}

/**
 * Passes bytes through and fails the stream with upload_too_large as soon as more than `ceiling` have passed, and
 * also when the source ends with its truncation signal set (the parser cut the file at its own cap, so what came
 * through is a prefix). The stream errors instead of ending, so nothing downstream can take a prefix for the file.
 */
export class CeilingStream extends Transform {
  private seen = 0;

  constructor(
    private readonly ceiling: number,
    private readonly source: TruncationSignal = {},
  ) {
    super();
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    this.seen += chunk.length;
    if (this.seen > this.ceiling) {
      done(new ProblemError('upload_too_large', `The upload is larger than ${this.ceiling} bytes.`));
      return;
    }
    done(null, chunk);
  }

  override _flush(done: TransformCallback): void {
    if (this.source.truncated === true) {
      done(new ProblemError('upload_too_large', `The upload is larger than ${this.ceiling} bytes.`));
      return;
    }
    done();
  }
}
