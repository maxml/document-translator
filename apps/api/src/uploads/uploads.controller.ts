import { Controller, HttpCode, Inject, Post, Req, UseFilters } from '@nestjs/common';
import { Transform, type Readable, type TransformCallback } from 'node:stream';
import type { AuthenticatedRequest } from '../auth/audience';
import { callerAccount } from '../jobs/account';
import { INTAKE } from '../jobs/intake.providers';
import { isRefusal, type IntakePort } from '../jobs/intake.port';
import { ProblemError, ProblemFilter } from '../problem';

/** The most the API reads from one upload; plan limits are the intake's rule and lower than this. */
export function uploadCeilingBytes(env: Record<string, string | undefined> = process.env): number {
  const raw = Number(env.UPLOAD_MAX_BYTES);
  return Number.isSafeInteger(raw) && raw > 0 ? raw : 27 * 1024 * 1024;
}

class CeilingStream extends Transform {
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

interface MultipartPart {
  file: Readable & { truncated?: boolean };
  filename: string;
  mimetype: string;
}

type UploadRequest = AuthenticatedRequest & { file(): Promise<MultipartPart | undefined> };

@UseFilters(ProblemFilter)
@Controller('uploads')
export class UploadsController {
  constructor(@Inject(INTAKE) private readonly intake: IntakePort) {}

  @Post()
  @HttpCode(201)
  async upload(@Req() request: UploadRequest): Promise<{ upload_id: string }> {
    const account = callerAccount(request);
    const ceiling = uploadCeilingBytes();
    // A declared length over the ceiling is refused before one byte of the body is read.
    const declared = Number(request.headers['content-length']);
    if (Number.isFinite(declared) && declared > ceiling) {
      throw new ProblemError('upload_too_large', `The declared size of ${declared} bytes is larger than ${ceiling} bytes.`);
    }
    const part = await request.file();
    if (part === undefined) throw new ProblemError('upload_missing', 'The request has no file part.');
    const limited = part.file.pipe(new CeilingStream(ceiling));
    part.file.on('error', (error) => limited.destroy(error));
    const result = await this.intake.receiveUpload(account, limited, part.filename, part.mimetype);
    if (part.file.truncated === true) {
      throw new ProblemError('upload_too_large', `The upload is larger than ${ceiling} bytes.`);
    }
    if (isRefusal(result)) throw new ProblemError(result.refusal.code, result.refusal.detail);
    return { upload_id: result.uploadId };
  }
}
