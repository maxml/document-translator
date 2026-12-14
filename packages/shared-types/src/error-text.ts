import authMessages from './errors/auth.messages.json';
import engineMessages from './errors/engine.messages.json';
import formatsMessages from './errors/formats.messages.json';
import intakeMessages from './errors/intake.messages.json';
import jobsApiMessages from './errors/jobs-api.messages.json';
import pdfMessages from './errors/pdf.messages.json';
import plansMessages from './errors/plans.messages.json';
import providerMessages from './errors/provider.messages.json';
import queueMessages from './errors/queue.messages.json';
import runtimeMessages from './errors/runtime.messages.json';
import storageMessages from './errors/storage.messages.json';
import translationMessages from './errors/translation.messages.json';

export interface ErrorText {
  message: string;
  next_step: string;
}

type Fragment = Record<string, ErrorText>;

// Every messages fragment of the errors directory. A job fails with a code from any of them (the worker's, the
// queue's, the model gateway's), so a client that shows the reason of a failed job reads this table, not the
// HTTP-only lookup of error-lookup.ts.
const FRAGMENTS: readonly Fragment[] = [
  authMessages,
  engineMessages,
  formatsMessages,
  intakeMessages,
  jobsApiMessages,
  pdfMessages,
  plansMessages,
  providerMessages,
  queueMessages,
  runtimeMessages,
  storageMessages,
  translationMessages,
];

/** The human message and the next step of a catalogue code, or undefined for a code the catalogue does not hold. */
export function errorText(code: string): ErrorText | undefined {
  for (const fragment of FRAGMENTS) {
    if (Object.prototype.hasOwnProperty.call(fragment, code)) return fragment[code];
  }
  return undefined;
}

/** Every code that has a message, in catalogue order. */
export function allErrorTextCodes(): string[] {
  return FRAGMENTS.flatMap((fragment) => Object.keys(fragment));
}
