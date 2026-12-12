import authMessages from './errors/auth.messages.json';
import engineMessages from './errors/engine.messages.json';
import formatsMessages from './errors/formats.messages.json';
import intakeMessages from './errors/intake.messages.json';
import jobsApiMessages from './errors/jobs-api.messages.json';
import pdfMessages from './errors/pdf.messages.json';
import plansMessages from './errors/plans.messages.json';
import queueMessages from './errors/queue.messages.json';
import storageMessages from './errors/storage.messages.json';
import { AUTH_ERROR_STATUS } from './errors/auth';
import { engineErrors } from './errors/engine';
import { formatsErrors } from './errors/formats';
import { intakeErrors } from './errors/intake';
import { jobsApiErrors } from './errors/jobs-api';
import { pdfErrors } from './errors/pdf';
import { queueErrors } from './errors/queue';

export interface ErrorDescription {
  status: number;
  message: string;
  next_step: string;
}

type Fragment = Record<string, { message: string; next_step: string }>;

// HTTP statuses of the domains whose files hold no status table of their own.
const PLAN_STATUS: Record<string, number> = {
  pdf_size_limit: 422,
  text_size_limit: 422,
  pdf_pages_limit: 422,
  translations_at_once_limit: 429,
};
const STORAGE_STATUS: Record<string, number> = {
  storage_full: 507,
  invalid_storage_key: 400,
  storage_not_found: 404,
  storage_write_failed: 500,
};

const DOMAINS: { fragment: Fragment; status: (code: string) => number | undefined }[] = [
  { fragment: authMessages, status: (code) => (AUTH_ERROR_STATUS as Record<string, { status: number }>)[code]?.status },
  { fragment: engineMessages, status: (code) => (engineErrors as Record<string, { status: number }>)[code]?.status },
  { fragment: formatsMessages, status: (code) => (formatsErrors as Record<string, { status: number }>)[code]?.status },
  { fragment: intakeMessages, status: (code) => (intakeErrors as Record<string, { status: number }>)[code]?.status },
  { fragment: jobsApiMessages, status: (code) => (jobsApiErrors as Record<string, { status: number }>)[code]?.status },
  { fragment: pdfMessages, status: (code) => (pdfErrors as Record<string, { status: number }>)[code]?.status },
  { fragment: plansMessages, status: (code) => PLAN_STATUS[code] },
  { fragment: queueMessages, status: (code) => (queueErrors as Record<string, { status: number }>)[code]?.status },
  { fragment: storageMessages, status: (code) => STORAGE_STATUS[code] },
];

/** Every code of the catalogue this module knows, with its HTTP status and its message. */
export function describeError(code: string): ErrorDescription | undefined {
  for (const domain of DOMAINS) {
    const entry = Object.prototype.hasOwnProperty.call(domain.fragment, code) ? domain.fragment[code] : undefined;
    const status = domain.status(code);
    if (entry !== undefined && status !== undefined) {
      return { status, message: entry.message, next_step: entry.next_step };
    }
  }
  return undefined;
}

export function knownErrorCodes(): string[] {
  return DOMAINS.flatMap((domain) => Object.keys(domain.fragment));
}
