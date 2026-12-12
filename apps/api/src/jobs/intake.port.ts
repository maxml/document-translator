import type { Readable } from 'node:stream';

/** The authenticated caller; every intake call takes it first. */
export interface IntakeAccount {
  accountId: string;
}

/** A refusal by the intake rules; `code` is a catalogue code and `detail` says what went wrong this time. */
export interface IntakeRefusal {
  refusal: { code: string; detail?: string };
}

/** One request to translate one file: the file bytes and the fields that go with them. */
export interface IntakeFileRequest {
  stream: Readable;
  declaredName: string;
  declaredType?: string | undefined;
  targetLanguage: string;
  /** Absent when the caller left it empty; detection then runs. */
  sourceLanguage?: string | undefined;
  idempotencyKey: string;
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
 * it passes the account and the request through and renders what comes back. A refusal of the intake rules is
 * thrown as the error class of its own catalogue (intake, formats, plans, auth) and the problem filter renders it
 * by its code; the port-level refusal result is used by the read side.
 */
export interface IntakePort {
  /** Reads the file, checks it, and creates the upload, the job and its first queue item in one step. */
  submit(account: IntakeAccount, request: IntakeFileRequest): Promise<{ jobId: string; created: boolean }>;
  getOutput(account: IntakeAccount, jobId: string, as?: string): Promise<OutputDescriptor | IntakeRefusal>;
  listJobs(account: IntakeAccount, page: { limit: number; cursor?: string }): Promise<JobListPage>;
  cancelJob(account: IntakeAccount, jobId: string): Promise<{ cancelled: true } | IntakeRefusal>;
}

export function isRefusal(value: object): value is IntakeRefusal {
  return 'refusal' in value;
}
