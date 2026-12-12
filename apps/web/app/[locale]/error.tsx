'use client';

import { useEffect } from 'react';
import { Alert, Button, PageShell, Stack } from '@document-translator/ui';
import { reportError } from '../../lib/error-reporter';

// Route-level error boundary for the `[locale]` segment: catches render/data
// errors inside the layout and keeps the chrome around the fallback.
// `global-error.tsx` only fires for errors in the root layout itself, so both
// are needed.
export default function RouteError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => {
    reportError(error, { boundary: 'route' });
  }, [error]);

  return (
    <PageShell>
      <Stack>
        <Alert severity="error" code="render_failed" title="This page could not be shown">
          {error.message} Try again, or go back to the start page.
        </Alert>
        <Button variant="secondary" onClick={reset}>
          Try again
        </Button>
      </Stack>
    </PageShell>
  );
}
