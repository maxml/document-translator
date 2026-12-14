'use client';

import { Alert } from '@document-translator/ui';
import { isApiError, type ApiError } from '@/layers/shared/api';

/** A failure of a request as an alert: the message of its code, what to do next, and the code itself. */
export function FailureAlert({ error }: { error: unknown }) {
  const failure: ApiError | undefined = isApiError(error) ? error : undefined;
  if (failure === undefined) {
    return (
      <Alert severity="error" code="unexpected_error" title="The page could not finish this step">
        {error instanceof Error ? error.message : 'An unexpected error stopped this step.'} Reload the page and try again.
      </Alert>
    );
  }
  const wait = failure.retryAfterSeconds === undefined ? '' : ` Wait ${failure.retryAfterSeconds} seconds before the next try.`;
  return (
    <Alert severity={failure.kind === 'connection' ? 'warning' : 'error'} code={failure.code} title={failure.message}>
      {failure.nextStep}
      {wait}
      {failure.detail !== undefined && failure.kind === 'problem' ? ` ${failure.detail}` : ''}
    </Alert>
  );
}
