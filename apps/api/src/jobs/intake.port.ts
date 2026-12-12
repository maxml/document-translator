import type { Readable } from 'node:stream';

/** The authenticated caller; every intake call takes it first. */
export interface IntakeAccount {
  accountId: string;
}

/** A refusal by the intake rules; `code` is a catalogue code and `detail` says what went wrong this time. */
export interface IntakeRefusal {
  refusal: { code: string; detail?: string };
}

export interface SubmitRequest {
  source: { kind: 'upload'; uploadId: string };
  targetLanguage: string;
  /** Absent when the caller left it empty; detection then runs. */
  sourceLanguage?: string;
}

export interface OutputDescriptor {
  storageKey: string;
  /** The stored name of the output, sanitized again before it reaches a header. */
  filename: string;
  contentType: string;
}

export interface JobListEntry {
  id: string;
  state: string;
  createdAt: string;
}

export interface JobListPage {
  items: JobListEntry[];
  total: number;
  nextCursor?: string;
}

/**
 * The one function set both doors call (the intake package of the product). The API holds no rule of its own:
 * it passes the account and the request through and renders what comes back.
 */
export interface IntakePort {
  receiveUpload(
    account: IntakeAccount,
    stream: Readable,
    declaredName: string,
    declaredType: string,
  ): Promise<{ uploadId: string } | IntakeRefusal>;
  submit(
    account: IntakeAccount,
    request: SubmitRequest,
    idempotencyKey: string,
  ): Promise<{ jobId: string } | IntakeRefusal>;
  getOutput(account: IntakeAccount, jobId: string, as?: string): Promise<OutputDescriptor | IntakeRefusal>;
  listJobs(account: IntakeAccount, page: { limit: number; cursor?: string }): Promise<JobListPage>;
  cancelJob(account: IntakeAccount, jobId: string): Promise<{ cancelled: true } | IntakeRefusal>;
}

export function isRefusal(value: object): value is IntakeRefusal {
  return 'refusal' in value;
}
