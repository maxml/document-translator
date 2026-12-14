import {
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UseFilters,
} from '@nestjs/common';
import type { Readable } from 'node:stream';
import type { FileStore } from '@document-translator/storage';
import { storageKey } from '@document-translator/storage';
import type { AuthenticatedRequest } from '../auth/audience';
import { ProblemError, ProblemFilter } from '../problem';
import { callerAccount } from './account';
import { contentDisposition } from './content-disposition';
import { INTAKE } from './intake.providers';
import { CeilingStream, uploadCeilingBytes } from './upload-limit';
import { isRefusal, type IntakePort } from './intake.port';
import { RESULT_STORE } from './tokens';
import { statusView } from './status.view';

interface MultipartPart {
  file: Readable & { truncated?: boolean };
  filename: string;
  mimetype: string;
}

type CreateRequest = AuthenticatedRequest & {
  query: Record<string, string | undefined>;
  file(): Promise<MultipartPart | undefined>;
};

// The language fields of a create are query parameters, so they are known before the body is read.
function fieldOf(request: CreateRequest, name: string): string | undefined {
  const value = request.query[name];
  return typeof value === 'string' ? value : undefined;
}

interface ReplyLike {
  header(name: string, value: string): unknown;
}

type Request = AuthenticatedRequest;

function refuse(result: { refusal: { code: string; detail?: string } }): never {
  throw new ProblemError(result.refusal.code, result.refusal.detail);
}

const KEY_PATTERN = /^[\x21-\x7e]{1,255}$/;

// The key is passed to the intake, whose transaction replays the same request and refuses a different one with
// the same key (idempotency_conflict). The API keeps no replay store of its own.
function idempotencyKeyOf(request: Request): string {
  const raw = request.headers['idempotency-key'];
  if (raw === undefined || raw === '') {
    throw new ProblemError('idempotency_key_required', 'The request has no idempotency key: send the Idempotency-Key header.');
  }
  if (typeof raw !== 'string' || !KEY_PATTERN.test(raw)) {
    throw new ProblemError('idempotency_key_invalid', 'The idempotency key must be 1 to 255 printable ASCII characters.');
  }
  return raw;
}

@UseFilters(ProblemFilter)
@Controller('jobs')
export class JobsController {
  constructor(
    @Inject(INTAKE) private readonly intake: IntakePort,
    @Inject(RESULT_STORE) private readonly results: () => Promise<FileStore>,
  ) {}

  // Another account's job and a job that does not exist both answer 404.
  private async ownedStatus(request: Request, jobId: string) {
    const status = await this.intake.getStatus(callerAccount(request), jobId);
    if (status === null) throw new ProblemError('job_not_found', 'No job with this id exists for your account.');
    return status;
  }

  @Post()
  @HttpCode(202)
  async create(
    @Req() request: CreateRequest,
    @Res({ passthrough: true }) reply: ReplyLike,
  ): Promise<{ id: string; state: string; status_url: string }> {
    const account = callerAccount(request);
    const idempotencyKey = idempotencyKeyOf(request);
    const ceiling = uploadCeilingBytes();
    // A declared length over the ceiling is refused before one byte of the body is read.
    const declared = Number(request.headers['content-length']);
    if (Number.isFinite(declared) && declared > ceiling) {
      throw new ProblemError('upload_too_large', `The declared size of ${declared} bytes is larger than ${ceiling} bytes.`);
    }
    const part = await request.file();
    if (part === undefined) throw new ProblemError('upload_missing', 'The request has no file part.');
    const targetLanguage = fieldOf(request, 'targetLanguage');
    if (targetLanguage === undefined || targetLanguage.trim() === '') {
      throw new ProblemError('invalid_input', 'The targetLanguage query parameter is missing.');
    }
    const sourceLanguage = fieldOf(request, 'sourceLanguage');
    // The file is streamed to the intake, never held whole in the API. The ceiling stops an endless body, and a file
    // the parser cut at its cap makes the stream fail instead of end, so no prefix reaches the intake as a file.
    const limited = part.file.pipe(new CeilingStream(ceiling, part.file));
    part.file.on('error', (error) => limited.destroy(error));
    // The intake may not be reading yet when the stream fails; the failure stays on the stream and its reader gets it.
    limited.on('error', () => undefined);
    try {
      const result = await this.intake.submit(account, {
        stream: limited,
        declaredName: part.filename,
        declaredType: part.mimetype,
        targetLanguage,
        // An empty source language means "not given": detection decides.
        ...(sourceLanguage !== undefined && sourceLanguage.trim() !== '' ? { sourceLanguage } : {}),
        idempotencyKey,
      });
      const url = `/jobs/${result.jobId}`;
      reply.header('Location', url);
      // A new job was committed queued. A replay answers the job as it is now, the state the status route reads.
      const state = result.created ? 'queued' : ((await this.intake.getStatus(account, result.jobId))?.state ?? 'queued');
      return { id: result.jobId, state, status_url: url };
    } finally {
      // A refusal before the body was read must not leave the request waiting on an unread file.
      part.file.resume();
    }
  }

  @Get(':id')
  async status(@Req() request: Request, @Param('id') id: string) {
    return statusView(id, await this.ownedStatus(request, id));
  }

  @Get(':id/output')
  async output(
    @Req() request: Request,
    @Param('id') id: string,
    @Query('as') as?: string,
  ): Promise<StreamableFile> {
    const status = await this.ownedStatus(request, id);
    if (status.state !== 'succeeded') {
      throw new ProblemError('output_not_ready', `The job is ${status.state}, so there is no output to download yet.`);
    }
    const found = await this.intake.getOutput(callerAccount(request), id, as);
    if (isRefusal(found)) refuse(found);
    const stream = 'stream' in found ? found.stream : await (await this.results()).get(storageKey(found.storageKey));
    return new StreamableFile(stream, {
      type: found.contentType,
      disposition: contentDisposition(found.filename),
    });
  }
}
