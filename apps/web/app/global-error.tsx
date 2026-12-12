'use client';

import { useEffect } from 'react';
import { Alert, Button, PageShell, RootDocument, Stack } from '@document-translator/ui';
import './globals.css';
import { reportError } from '../lib/error-reporter';

export default function GlobalError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => {
    reportError(error, { boundary: 'global' });
  }, [error]);

  return (
    <RootDocument lang="en">
      <PageShell>
        <Stack>
          <Alert severity="error" code="render_failed" title="The application could not start">
            {error.message} Reload the page. If it keeps happening, tell the operator.
          </Alert>
          <Button variant="secondary" onClick={reset}>
            Try again
          </Button>
        </Stack>
      </PageShell>
    </RootDocument>
  );
}
