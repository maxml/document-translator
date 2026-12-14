import { randomUUID } from 'node:crypto';
import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { AuthError } from '@document-translator/auth';
import type { PlanLimitError } from '@document-translator/plans';
import { describeError } from '@document-translator/shared-types';
import { reportError } from '../error-reporter';
import { ProblemError, problemFor, type Problem } from './problem';

interface ReplyLike {
  status(code: number): ReplyLike;
  header(name: string, value: string): ReplyLike;
  send(body: string): unknown;
}

const IDEMPOTENCY_CODES: Record<string, string> = {
  IDEMPOTENCY_KEY_REQUIRED: 'idempotency_key_required',
  IDEMPOTENCY_KEY_INVALID: 'idempotency_key_invalid',
  IDEMPOTENCY_KEY_REUSED: 'idempotency_key_reused',
  IDEMPOTENCY_KEY_IN_USE: 'idempotency_key_in_use',
};

interface Classified {
  code: string;
  detail?: string;
  headers?: Record<string, string>;
  report?: boolean;
}

// The plans package exports the error type only; its class is recognised by its name and its fields.
function isPlanLimitError(value: unknown): value is PlanLimitError {
  return (
    value instanceof Error &&
    value.name === 'PlanLimitError' &&
    typeof (value as { code?: unknown }).code === 'string' &&
    typeof (value as { detail?: { limit?: unknown } }).detail?.limit === 'string'
  );
}

function classify(exception: unknown): Classified {
  if (exception instanceof ProblemError) {
    return { code: exception.code, detail: exception.detail, headers: exception.headers };
  }
  if (isPlanLimitError(exception)) {
    const { limit, value, plan } = exception.detail;
    return { code: exception.code, detail: `The ${plan} plan allows ${value} for ${limit.replace(/_/g, ' ')}.` };
  }
  // The refusals of the intake and format packages: their message already holds the cause of this request.
  if (
    exception instanceof Error &&
    (exception.name === 'IntakeError' || exception.name === 'FormatError') &&
    typeof (exception as { code?: unknown }).code === 'string'
  ) {
    return { code: (exception as unknown as { code: string }).code, detail: exception.message };
  }
  // Expected operational refusals of the storage and engine packages keep their catalogue code and status. Their own
  // message is not shown: it may name a path or an address, so the detail is the catalogue's.
  if (
    exception instanceof Error &&
    (exception.name === 'StorageError' || exception.name === 'EngineError') &&
    typeof (exception as { code?: unknown }).code === 'string' &&
    describeError((exception as unknown as { code: string }).code) !== undefined
  ) {
    return { code: (exception as unknown as { code: string }).code };
  }
  if (exception instanceof AuthError) {
    return {
      code: exception.code,
      headers: {
        ...(exception.retryAfterSeconds === undefined ? {} : { 'Retry-After': String(exception.retryAfterSeconds) }),
        ...(exception.code === 'unauthenticated' ? { 'WWW-Authenticate': 'Bearer' } : {}),
      },
    };
  }
  if (exception instanceof HttpException) {
    const body = exception.getResponse();
    const raw = typeof body === 'object' && body !== null ? (body as { code?: unknown; message?: unknown }) : {};
    const mapped = typeof raw.code === 'string' ? IDEMPOTENCY_CODES[raw.code] : undefined;
    if (mapped !== undefined) {
      return { code: mapped, detail: typeof raw.message === 'string' ? raw.message : undefined };
    }
    if (exception.getStatus() === 413) {
      return { code: 'upload_too_large', detail: 'The request body is larger than the service accepts.' };
    }
    if (exception.getStatus() === 404) {
      return { code: 'job_not_found', detail: 'No such route or resource.' };
    }
    if (exception.getStatus() < 500) {
      return { code: 'invalid_input', detail: 'The request could not be understood.' };
    }
  }
  const fastifyStatus = (exception as { statusCode?: unknown } | null)?.statusCode;
  if (fastifyStatus === 413) {
    return { code: 'upload_too_large', detail: 'The request body is larger than the service accepts.' };
  }
  return { code: 'internal_error', report: true };
}

/**
 * The problem an error becomes, for any door: REST renders it as application/problem+json and the MCP door as the
 * text of a tool error, so both give the same code, message and next step for the same refusal.
 */
export function problemOf(exception: unknown, correlationId: string): { problem: Problem; headers: Record<string, string> } {
  const classified = classify(exception);
  if (classified.report === true) reportError(exception, { correlationId });
  return { problem: problemFor(classified.code, classified.detail, correlationId), headers: classified.headers ?? {} };
}

/** The one place that turns an error of the jobs routes into application/problem+json. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const reply = http.getResponse<ReplyLike>();
    const request = http.getRequest<{ id?: unknown }>();
    const correlationId = typeof request.id === 'string' ? request.id : randomUUID();
    const { problem, headers } = problemOf(exception, correlationId);
    let out = reply.status(problem.status);
    for (const [name, value] of Object.entries(headers)) out = out.header(name, value);
    out.header('content-type', 'application/problem+json').send(JSON.stringify(problem));
  }
}
