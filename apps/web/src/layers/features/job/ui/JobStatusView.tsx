'use client';

import { useMutation } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { Alert, Button, Panel, ProgressBar, Stack, Table, Text, TextLink } from '@document-translator/ui';
import { downloadOutput, failureText, statusView, type JobStatus, type KeptStrings } from '@/layers/shared/api';
import { paths, saveFile } from '@/layers/shared/lib';
import { FailureAlert } from '@/layers/shared/ui';
import { useJobPolling } from '../model/useJobPolling';

function progressText(status: JobStatus): string {
  const { done, total } = status.units;
  if (total === 0) return 'The service is working on the document.';
  // No percent means the total is not final (it grows while the document is read): count what is done, no "of".
  if (status.percent === null) return `${done} ${done === 1 ? 'part' : 'parts'} translated so far.`;
  return `${done} of ${total} parts translated.`;
}

// The name of a language as the form shows it ("English"), falling back to the code the service sent.
function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

const NOT_SENT_REASON_TEXT: Record<string, string> = {
  run_budget: 'the repair time of the run had run out',
  slots_busy: 'no repair slot was free before the repair time ran out',
  provider_not_configured: 'no model key is configured',
  turn_store_unavailable: 'the stored turns of the model could not be read',
  budget_exceeded: 'the cost cap of the job was reached',
  step_error: 'the repair step failed before any request',
};

/** What the model repair left alone: the count with the reasons, or null when every flagged part was sent (or the job has no count). */
function notSentText(status: JobStatus): string | null {
  const notSent = status.flagged_not_sent;
  if (notSent === null || notSent === undefined || notSent.count === 0) return null;
  const why = Object.entries(notSent.reasons).map(([reason, n]) => `${n}: ${NOT_SENT_REASON_TEXT[reason] ?? reason}`).join('; ');
  return `${notSent.count} ${notSent.count === 1 ? 'part' : 'parts'} flagged by the automatic check ${notSent.count === 1 ? 'was' : 'were'} not sent to the language model (${why}). ${notSent.count === 1 ? 'It keeps' : 'They keep'} the translation engine's output, which may be translated sentence by sentence or left in the source language.`;
}

function languageText(status: JobStatus): string {
  if (status.source_language === null) return 'Not reported';
  const origin =
    status.source_language_origin === 'detected'
      ? 'detected automatically'
      : status.source_language_origin === 'user'
        ? 'chosen by you'
        : 'origin not reported';
  return `${languageName(status.source_language)} (${origin})`;
}

// A long document (a PDF of many pages) can run for minutes. After this long on screen the page says so.
const SLOW_AFTER_MS = 45_000;

function Running({ status, slowAfterMs }: { status: JobStatus; slowAfterMs: number }) {
  const label = statusView(status).label;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), slowAfterMs);
    return () => clearTimeout(timer);
  }, [slowAfterMs]);
  return (
    <Stack>
      <ProgressBar label={label} value={status.percent === null || (status.units.total === 0 && status.percent === 0) ? null : status.percent} />
      <Text variant="muted">{progressText(status)}</Text>
      {slow ? (
        <Text variant="muted">
          This is taking longer than usual. Your translation keeps running on the
          server: you can close this page and open it again from your recent translations.
        </Text>
      ) : null}
    </Stack>
  );
}

/** The most kept parts the page lists, and the most characters of each it shows. */
export const KEPT_SHOWN_ITEMS = 10;
export const KEPT_SHOWN_CHARS = 200;

/**
 * Which parts stayed in the source language, quoted from the document: the first few, each cut and marked when long
 * (or already cut by the service), and how many more there are. Nothing when the job has no such list.
 */
function KeptList({ kept }: { kept: KeptStrings | null }) {
  const headingId = useId();
  if (kept === null || kept.items.length === 0) return null;
  const shown = kept.items.slice(0, KEPT_SHOWN_ITEMS);
  const more = kept.items.length + kept.omitted - shown.length;
  return (
    <section aria-labelledby={headingId}>
      <Stack>
        <Text id={headingId}>Parts of the text that stayed in the source language:</Text>
        <ul className="flex list-disc flex-col gap-1 pl-5">
          {shown.map((item, at) => {
            const points = Array.from(item.text);
            const cut = item.truncated || points.length > KEPT_SHOWN_CHARS;
            return (
              <li key={at} className="break-words">
                {cut ? `${points.slice(0, KEPT_SHOWN_CHARS).join('')}...` : item.text}
                {cut ? (
                  <Text variant="muted" className="inline">
                    {' (shortened)'}
                  </Text>
                ) : null}
              </li>
            );
          })}
        </ul>
        {more > 0 ? <Text variant="muted">{`And ${more} more ${more === 1 ? 'part' : 'parts'} not listed here.`}</Text> : null}
      </Stack>
    </section>
  );
}

function Succeeded({ id, status }: { id: string; status: JobStatus }) {
  const download = useMutation({
    mutationFn: async () => {
      const file = await downloadOutput(id);
      saveFile(file.blob, file.filename);
    },
  });
  const view = statusView(status);
  const rows = [
    { item: 'Source language', value: languageText(status) },
    { item: 'Parts of the text improved by the model', value: String(status.improved_blocks) },
  ];
  return (
    <Stack gap="large">
      {view.nothingTranslated ? (
        <Alert severity="warning" title="Nothing was translated">
          {view.keptNotice} You can still download that file, but it is not a translation.
        </Alert>
      ) : (
        <Alert severity="success" title="Your translation is ready">
          {view.keptNotice === null
            ? 'Download the translated file below.'
            : 'Download the translated file below. It is not complete: some parts of the text stayed in the source language, as the warning says.'}
        </Alert>
      )}
      {view.nothingTranslated ? null : status.low_confidence ? (
        <Alert severity="warning" title="The translation has low confidence">
          {view.keptNotice ?? 'Some parts of the text may be translated less accurately.'} Read the result before you rely on it.
        </Alert>
      ) : view.keptNotice !== null ? (
        <Alert severity="warning" title="Part of the document was not translated">
          {view.keptNotice} Read the result before you rely on it.
        </Alert>
      ) : null}
      {view.kept > 0 ? <KeptList kept={status.kept_strings} /> : null}
      {notSentText(status) === null ? null : (
        <Alert severity="warning" title="Some flagged parts were not repaired by the model">
          {notSentText(status)}
        </Alert>
      )}
      {download.isError ? <FailureAlert error={download.error} /> : null}
      <Stack align="start">
        <Button
          variant={view.nothingTranslated ? 'secondary' : 'primary'}
          loading={download.isPending}
          onClick={() => download.mutate()}
        >
          {view.nothingTranslated ? 'Download the original text as a file' : 'Download translated file'}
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

export function JobStatusView({
  id,
  intervalMs,
  slowAfterMs = SLOW_AFTER_MS,
}: {
  id: string;
  intervalMs?: number;
  slowAfterMs?: number;
}) {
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
          <Running status={status} slowAfterMs={slowAfterMs} />
        )
      ) : null}
    </Panel>
  );
}
