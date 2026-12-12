import { Transform, type TransformCallback } from 'node:stream';
import { ProblemError } from '../problem';

/** The most the API reads from one upload; plan limits are the intake's rule and lower than this. */
export function uploadCeilingBytes(env: Record<string, string | undefined> = process.env): number {
  const raw = Number(env.UPLOAD_MAX_BYTES);
  return Number.isSafeInteger(raw) && raw > 0 ? raw : 27 * 1024 * 1024;
}

/** Passes bytes through and fails the stream with upload_too_large as soon as more than `ceiling` have passed. */
export class CeilingStream extends Transform {
  private seen = 0;

  constructor(private readonly ceiling: number) {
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
}
