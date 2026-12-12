import type { Readable } from 'node:stream';
import type { FileStore } from '@document-translator/storage';
import { storageKey } from '@document-translator/storage';
import { ProblemError } from '../problem';
import { isRefusal, type IntakeAccount, type IntakePort } from './intake.port';

export interface OpenedOutput {
  stream: Readable;
  filename: string;
  contentType: string;
}

/**
 * The output of a job as a stream, for both doors: the intake decides what the account may read, this only opens the
 * stored object. A refusal of the intake is thrown with its own code.
 */
export async function openOutput(
  intake: IntakePort,
  results: () => Promise<FileStore>,
  account: IntakeAccount,
  jobId: string,
  as?: string,
): Promise<OpenedOutput> {
  const found = await intake.getOutput(account, jobId, as);
  if (isRefusal(found)) throw new ProblemError(found.refusal.code, found.refusal.detail);
  const stream =
    found.stream ??
    (found.storageKey === undefined ? undefined : await (await results()).get(storageKey(found.storageKey)));
  if (stream === undefined) throw new ProblemError('output_not_ready', 'The output has no stored file yet.');
  return { stream, filename: found.filename, contentType: found.contentType };
}
