import { engineErrors } from '@document-translator/shared-types/errors/engine';

export type EngineErrorCode = keyof typeof engineErrors;

export class EngineError extends Error {
  readonly code: EngineErrorCode;
  readonly details?: { source: string; target: string };

  constructor(
    code: EngineErrorCode,
    message?: string,
    details?: { source: string; target: string },
  ) {
    super(message ?? code);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = 'EngineError';
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}
