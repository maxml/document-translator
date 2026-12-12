import { formatsErrors } from '@document-translator/shared-types/errors/formats';
import messages from '@document-translator/shared-types/errors/formats.messages.json';

export type FormatErrorCode = keyof typeof formatsErrors;

/** A refusal of the format layer. The catalogue (codes, statuses, messages) lives in packages/shared-types/src/errors/formats.*. */
export class FormatError extends Error {
  readonly code: FormatErrorCode;
  readonly status: number;
  readonly next_step: string;

  constructor(code: FormatErrorCode, detail?: string) {
    const entry = (messages as Record<string, { message: string; next_step: string }>)[code]!;
    super(detail ? `${entry.message} ${detail}` : entry.message);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = 'FormatError';
    this.code = code;
    this.status = formatsErrors[code].status;
    this.next_step = entry.next_step;
  }
}
