import type { Readable } from 'node:stream';
import type { JobStatus } from '@document-translator/db';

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

interface OutputDescriptorBase {
  /** The stored name of the output, sanitized again before it reaches a header. */
  filename: string;
  contentType: string;
}

/** An output the API reads from the result store by key. */
export interface StoredOutputDescriptor extends OutputDescriptorBase {
  storageKey: string;
}

/** An output the intake already built and hands over as a stream (`getOutput` of the intake package). */
export interface StreamOutputDescriptor extends OutputDescriptorBase {
  stream: Readable;
}

export type OutputDescriptor = StoredOutputDescriptor | StreamOutputDescriptor;

/** The status of a job as the rows hold it, with the source language and who named it. */
export interface IntakeStatus extends JobStatus {
  sourceLanguage: string | null;
  sourceLanguageOrigin: 'user' | 'detected' | null;
}

/**
 * The one function set both doors call (the intake package of the product). The API holds no rule of its own:
 * it passes the account and the request through and renders what comes back. A refusal of the intake rules is
 * thrown as the error class of its own catalogue (intake, formats, plans, auth) and the problem filter renders it
 * by its code; the port-level refusal result is used by the read side. Listing and cancelling jobs are not in
 * this delivery (docs/decisions/DT-040.md).
 */
export interface IntakePort {
  /** Reads the file, checks it, and creates the upload, the job and its first queue item in one step. */
  submit(account: IntakeAccount, request: IntakeFileRequest): Promise<{ jobId: string; created: boolean }>;
  /** The job of this account, or null when there is none; another account's job is null as well. */
  getStatus(account: IntakeAccount, jobId: string): Promise<IntakeStatus | null>;
  getOutput(account: IntakeAccount, jobId: string, as?: string): Promise<OutputDescriptor | IntakeRefusal>;
  /** The most recent jobs of this account, newest first; the jobs of other accounts are never in the list. */
  listRecent(account: IntakeAccount, limit: number): Promise<RecentJob[]>;
}

export interface RecentJob {
  jobId: string;
  state: string;
  targetLanguage: string;
  sourceLanguage: string | null;
  errorCode: string | null;
  /** How many blocks of a finished translation stayed in the source language. */
  lowConfidenceCount: number;
  createdAt: Date;
}

export function isRefusal(value: object): value is IntakeRefusal {
  return 'refusal' in value;
}
