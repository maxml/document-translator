import { intakeErrors } from '@document-translator/shared-types/errors/intake';
import messages from '@document-translator/shared-types/errors/intake.messages.json';

export type IntakeErrorCode = keyof typeof intakeErrors;

/**
 * A refusal of the intake itself. Refusals that belong to another catalogue keep their own class and code:
 * PlanLimitError (plans), FormatError (formats) and AuthError `account_blocked` (auth).
 */
export class IntakeError extends Error {
  readonly code: IntakeErrorCode;
  readonly status: number;
  readonly next_step: string;

  constructor(code: IntakeErrorCode, detail?: string) {
    const entry = (messages as Record<string, { message: string; next_step: string }>)[code]!;
    super(detail ? `${entry.message} ${detail}` : entry.message);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = 'IntakeError';
    this.code = code;
    this.status = intakeErrors[code].status;
    this.next_step = entry.next_step;
  }
}
