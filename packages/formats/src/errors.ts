import { formatsErrors } from '@document-translator/shared-types/errors/formats';
import messages from '@document-translator/shared-types/errors/formats.messages.json';
import { pdfErrors } from '@document-translator/shared-types/errors/pdf';
import pdfMessages from '@document-translator/shared-types/errors/pdf.messages.json';

export type FormatErrorCode = keyof typeof formatsErrors | keyof typeof pdfErrors;

const ALL_MESSAGES = { ...messages, ...pdfMessages } as Record<string, { message: string; next_step: string }>;
const ALL_STATUS: Record<string, { status: number }> = { ...formatsErrors, ...pdfErrors };

/**
 * A refusal of the format layer. The catalogue (codes, statuses, messages) lives in packages/shared-types/src/errors/formats.*,
 * and in pdf.* for the codes of a damaged or protected PDF.
 */
export class FormatError extends Error {
  readonly code: FormatErrorCode;
  readonly status: number;
  readonly next_step: string;

  constructor(code: FormatErrorCode, detail?: string) {
    const entry = ALL_MESSAGES[code]!;
    super(detail ? `${entry.message} ${detail}` : entry.message);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = 'FormatError';
    this.code = code;
    this.status = ALL_STATUS[code]!.status;
    this.next_step = entry.next_step;
  }
}
