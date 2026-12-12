import { engineErrors } from '@document-translator/shared-types/errors/engine';

export type EngineErrorCode = keyof typeof engineErrors;

export class EngineError extends Error {
  readonly code: EngineErrorCode;
  readonly details?: { source: string; target: string };
  /** The HTTP status of the answer, on an `engine_unavailable` that came from an answer; absent when nothing answered. */
  readonly httpStatus?: number;
  /**
   * True when the engine had taken this text and then dropped the connection or did not answer in time. Absent when the
   * call never reached the engine, or when the engine was lost on a request that carries no text.
   */
  lostAtWork?: boolean;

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
