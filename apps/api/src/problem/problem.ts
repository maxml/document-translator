import { describeError } from '@document-translator/shared-types';

/** An error that names a catalogue code and says what went wrong in this one request. */
export class ProblemError extends Error {
  constructor(
    readonly code: string,
    readonly detail?: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(code);
    this.name = 'ProblemError';
  }
}

export interface Problem {
  type: string;
  title: string;
  status: number;
  code: string;
  detail: string;
  message: string;
  next_step: string;
  correlation_id: string;
}

export function problemFor(code: string, detail: string | undefined, correlationId: string): Problem {
  const described = describeError(code) ?? describeError('internal_error');
  if (described === undefined) throw new Error('the catalogue has no internal_error');
  const known = describeError(code) !== undefined;
  const effective = known ? code : 'internal_error';
  return {
    type: `urn:document-translator:problem:${effective}`,
    title: described.message,
    status: described.status,
    code: effective,
    detail: detail ?? `The request was refused with ${effective}: ${described.message}`,
    message: described.message,
    next_step: described.next_step,
    correlation_id: correlationId,
  };
}
