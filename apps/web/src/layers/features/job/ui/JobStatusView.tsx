'use client';

import { useMutation } from '@tanstack/react-query';
import { Alert, Button, Panel, ProgressBar, Stack, Table, Text, TextLink } from '@document-translator/ui';
import { downloadOutput, failureText, type JobStatus } from '@/layers/shared/api';
import { paths, saveFile } from '@/layers/shared/lib';
import { FailureAlert } from '@/layers/shared/ui';
import { useJobPolling } from '../model/useJobPolling';

const STATE_LABEL: Record<string, string> = {
  received: 'Received',
  checking: 'Checking the file',
  queued: 'Waiting for a free worker',
  running: 'Translating',
  succeeded: 'Translation ready',
  failed: 'Translation failed',
  cancelled: 'Cancelled',
};

function progressText(status: JobStatus): string {
  const { done, total } = status.units;
  return total === 0 ? 'The document is being prepared.' : `${done} of ${total} parts translated.`;
}

function languageText(status: JobStatus): string {
  if (status.source_language === null) return 'Not reported';
  const origin =
    status.source_language_origin === 'detected'
      ? 'detected automatically'
      : status.source_language_origin === 'user'
        ? 'chosen by you'
        : 'origin not reported';
  return `${status.source_language} (${origin})`;
}

function Running({ status }: { status: JobStatus }) {
  const label = STATE_LABEL[status.state] ?? status.state;
  return (
    <Stack>
      <ProgressBar label={label} value={status.percent ?? 0} />
      <Text variant="muted">{progressText(status)}</Text>
    </Stack>
  );
}

function Succeeded({ id, status }: { id: string; status: JobStatus }) {
  const download = useMutation({
    mutationFn: async () => {
      const file = await downloadOutput(id);
      saveFile(file.blob, file.filename);
    },
  });
  const rows = [
    { item: 'Source language', value: languageText(status) },
    { item: 'Blocks improved by the model', value: String(status.improved_blocks) },
  ];
  return (
    <Stack gap="large">
      <Alert severity="success" code="succeeded" title="Your translation is ready">
        Download the translated file below.
      </Alert>
      {status.low_confidence ? (
        <Alert severity="warning" code="low_confidence" title="The translation has low confidence">
          {status.low_confidence_count > 0
            ? `${status.low_confidence_count} ${status.low_confidence_count === 1 ? 'block may' : 'blocks may'} be translated less accurately. Read the result before you rely on it.`
            : 'Some blocks may be translated less accurately. Read the result before you rely on it.'}
        </Alert>
      ) : null}
      {download.isError ? <FailureAlert error={download.error} /> : null}
      <Stack align="start">
        <Button loading={download.isPending} onClick={() => download.mutate()}>
          Download translated file
        </Button>
      </Stack>
      <Table
        caption="About this translation"
        columns={[
          { key: 'item', header: 'Item' },
          { key: 'value', header: 'Value' },
        ]}
        rows={rows}
        emptyText="Nothing to show."
      />
    </Stack>
  );
}

function Failed({ status }: { status: JobStatus }) {
  const failure =
    status.error_code === null
      ? failureText('no_reason_given', 'The translation stopped and the service gave no reason.')
      : failureText(status.error_code);
  return (
    <Stack>
      <Alert severity="error" code={failure.code} title={failure.message}>
        {failure.nextStep}
      </Alert>
      {status.units.dead > 0 ? (
        <Text variant="muted">{`${status.units.dead} of ${status.units.total} parts could not be translated.`}</Text>
      ) : null}
      <Stack align="start">
        <TextLink href={paths.home} variant="button">
          Start a new translation
        </TextLink>
      </Stack>
    </Stack>
  );
}

export function JobStatusView({ id, intervalMs }: { id: string; intervalMs?: number }) {
  const { status, trouble, fatal } = useJobPolling(id, intervalMs);

  return (
    <Panel title="Your translation">
      <Text variant="mono">{`Job ${id}`}</Text>
      {trouble !== undefined ? (
        <Alert
          severity="warning"
          code={trouble.code}
          title={trouble.kind === 'connection' ? 'Connection to the service lost' : trouble.message}
        >
          {trouble.kind === 'connection'
            ? 'Your translation keeps running on the server. This page tries again by itself and carries on when the service answers.'
            : `${trouble.nextStep} This page tries again by itself.`}
        </Alert>
      ) : null}
      {fatal !== undefined ? (
        <Stack>
          <FailureAlert error={fatal} />
          <Stack align="start">
            <TextLink href={fatal.status === 401 ? `${paths.signIn}?next=${encodeURIComponent(paths.job(id))}` : paths.home} variant="button">
              {fatal.status === 401 ? 'Sign in' : 'Start a new translation'}
            </TextLink>
          </Stack>
        </Stack>
      ) : null}
      {status === undefined && fatal === undefined && trouble === undefined ? (
        <Text variant="muted">Loading the translation...</Text>
      ) : null}
      {status !== undefined && fatal === undefined ? (
        status.state === 'succeeded' ? (
          <Succeeded id={id} status={status} />
        ) : status.state === 'failed' ? (
          <Failed status={status} />
        ) : status.state === 'cancelled' ? (
          <Alert severity="info" code="cancelled" title="This translation was cancelled">
            Start a new translation when you are ready.
          </Alert>
        ) : (
          <Running status={status} />
        )
      ) : null}
    </Panel>
  );
}
