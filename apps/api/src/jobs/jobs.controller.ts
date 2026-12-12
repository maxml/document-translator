import {
  type ExecutionContext,
  Controller,
  Delete,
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
import { Idempotent } from '@nestjs/idempotency';
import type { Readable } from 'node:stream';
import { getJobStatus, type DbClient } from '@document-translator/db';
import type { FileStore } from '@document-translator/storage';
import { storageKey } from '@document-translator/storage';
import type { AuthenticatedRequest } from '../auth/audience';
import { ProblemError, ProblemFilter } from '../problem';
import { callerAccount } from './account';
import { contentDisposition } from './content-disposition';
import { INTAKE } from './intake.providers';
import { CeilingStream, uploadCeilingBytes } from './upload-limit';
import { isRefusal, type IntakePort } from './intake.port';
import { JOBS_DB, RESULT_STORE } from './tokens';
import { statusView } from './status.view';

interface MultipartPart {
  file: Readable & { truncated?: boolean };
  filename: string;
  mimetype: string;
  fields: Record<string, { value?: unknown } | undefined>;
}

type CreateRequest = AuthenticatedRequest & {
  query: Record<string, string | undefined>;
  file(): Promise<MultipartPart | undefined>;
};

// The key and the language fields of a create: a field that precedes the file part, or a query parameter.
function fieldOf(request: CreateRequest, part: MultipartPart, name: string): string | undefined {
  const sent = part.fields[name]?.value;
  const value = typeof sent === 'string' ? sent : request.query[name];
  return typeof value === 'string' ? value : undefined;
}

const DEFAULT_PAGE = 20;
const MAX_PAGE = 100;

interface ReplyLike {
  header(name: string, value: string): unknown;
}

type Request = AuthenticatedRequest;

// The idempotency scope is the caller's account, so one account's key can never replay another's response.
const scopeOfAccount = (request: Request): string | undefined => request.principal?.accountId;

// A multipart body is a stream the interceptor must not consume, so a retry is recognised by what the headers
// and the query say: the declared length and the language fields. A different file of the same length under the
// same key is still caught by the intake itself, which refuses a reused key with another request.
function fingerprintOf(_payload: unknown, context: ExecutionContext): unknown {
  const request = context.switchToHttp().getRequest<CreateRequest>();
  return { length: request.headers['content-length'], query: request.query };
}

function refuse(result: { refusal: { code: string; detail?: string } }): never {
  throw new ProblemError(result.refusal.code, result.refusal.detail);
}

function invalid(detail: string): never {
  throw new ProblemError('invalid_input', detail);
}

@UseFilters(ProblemFilter)
@Controller('jobs')
export class JobsController {
  constructor(
    @Inject(INTAKE) private readonly intake: IntakePort,
    @Inject(JOBS_DB) private readonly db: DbClient,
    @Inject(RESULT_STORE) private readonly results: () => Promise<FileStore>,
  ) {}

  // Another account's job and a job that does not exist both answer 404.
  private async ownedStatus(accountId: string, jobId: string) {
    const status = await getJobStatus(this.db, accountId, jobId);
    if (status === null) throw new ProblemError('job_not_found', 'No job with this id exists for your account.');
    return status;
  }

  @Post()
  @HttpCode(202)
  @Idempotent({ required: true, scope: { http: scopeOfAccount }, ttl: '24h', fingerprint: fingerprintOf })
  async create(
    @Req() request: CreateRequest,
    @Res({ passthrough: true }) reply: ReplyLike,
  ): Promise<{ id: string; state: string; status_url: string }> {
    const account = callerAccount(request);
    const ceiling = uploadCeilingBytes();
    // A declared length over the ceiling is refused before one byte of the body is read.
    const declared = Number(request.headers['content-length']);
    if (Number.isFinite(declared) && declared > ceiling) {
      throw new ProblemError('upload_too_large', `The declared size of ${declared} bytes is larger than ${ceiling} bytes.`);
    }
    const part = await request.file();
    if (part === undefined) throw new ProblemError('upload_missing', 'The request has no file part.');
    const targetLanguage = fieldOf(request, part, 'targetLanguage');
    if (targetLanguage === undefined || targetLanguage.trim() === '') {
      throw new ProblemError('invalid_input', 'The targetLanguage field is missing; send it before the file part or as a query parameter.');
    }
    const sourceLanguage = fieldOf(request, part, 'sourceLanguage');
    // The file is streamed to the intake, never held whole in the API; the ceiling stops an endless body.
    const limited = part.file.pipe(new CeilingStream(ceiling));
    part.file.on('error', (error) => limited.destroy(error));
    const result = await this.intake.submit(account, {
      stream: limited,
      declaredName: part.filename,
      declaredType: part.mimetype,
      targetLanguage,
      // An empty source language means "not given": detection decides.
      ...(sourceLanguage !== undefined && sourceLanguage.trim() !== '' ? { sourceLanguage } : {}),
      idempotencyKey: String(request.headers['idempotency-key']),
    });
    if (part.file.truncated === true) {
      throw new ProblemError('upload_too_large', `The upload is larger than ${ceiling} bytes.`);
    }
    const url = `/jobs/${result.jobId}`;
    reply.header('Location', url);
    return { id: result.jobId, state: 'received', status_url: url };
  }

  @Get()
  async list(
    @Req() request: Request,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ) {
    const account = callerAccount(request);
    const size = limit === undefined ? DEFAULT_PAGE : Number(limit);
    if (!Number.isInteger(size) || size < 1 || size > MAX_PAGE) invalid(`The limit must be a whole number from 1 to ${MAX_PAGE}.`);
    const page = await this.intake.listJobs(account, { limit: size, ...(cursor ? { cursor } : {}) });
    return { items: page.items, total: page.total, next_cursor: page.nextCursor ?? null };
  }

  @Get(':id')
  async status(@Req() request: Request, @Param('id') id: string) {
    const account = callerAccount(request);
    return statusView(id, await this.ownedStatus(account.accountId, id));
  }

  @Get(':id/output')
  async output(
    @Req() request: Request,
    @Param('id') id: string,
    @Query('as') as?: string,
  ): Promise<StreamableFile> {
    const account = callerAccount(request);
    const status = await this.ownedStatus(account.accountId, id);
    if (status.state !== 'succeeded') {
      throw new ProblemError('output_not_ready', `The job is ${status.state}, so there is no output to download yet.`);
    }
    const found = await this.intake.getOutput(account, id, as);
    if (isRefusal(found)) refuse(found);
    const store = await this.results();
    const stream = await store.get(storageKey(found.storageKey));
    return new StreamableFile(stream, {
      type: found.contentType,
      disposition: contentDisposition(found.filename),
    });
  }

  @Delete(':id')
  @HttpCode(200)
  async cancel(@Req() request: Request, @Param('id') id: string) {
    const account = callerAccount(request);
    await this.ownedStatus(account.accountId, id);
    const result = await this.intake.cancelJob(account, id);
    if (isRefusal(result)) refuse(result);
    return { id, cancelled: true };
  }
}
