import { engineErrors } from '@document-translator/shared-types/errors/engine';

export type EngineErrorCode = keyof typeof engineErrors;

export class EngineError extends Error {
  readonly code: EngineErrorCode;
  readonly details?: { source: string; target: string };
  /** The HTTP status of the answer, on an `engine_unavailable` that came from an answer; absent when nothing answered. */
  readonly httpStatus?: number;

  constructor(
    code: EngineErrorCode,
    message?: string,
    details?: { source: string; target: string },
    httpStatus?: number,
  ) {
    super(message ?? code);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = 'EngineError';
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
    if (httpStatus !== undefined) {
      this.httpStatus = httpStatus;
    }
  }
}
