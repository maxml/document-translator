'use client';

import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Alert, Button, FileDropArea, Form, Select, Stack, TextLink } from '@document-translator/ui';
import { createJob, isApiError } from '@/layers/shared/api';
import { paths, recalledLanguages } from '@/layers/shared/lib';
import { FailureAlert } from '@/layers/shared/ui';
import { FILE_ACCEPT, FORMATS_HINT, SOURCE_OPTIONS, TARGET_OPTIONS } from '../model/options';

function newKey(): string {
  return globalThis.crypto.randomUUID();
}

export interface CreatedRequest {
  fileName: string;
  sourceLanguage: string;
  targetLanguage: string;
}

export function TranslateForm({ onCreated }: { onCreated: (jobId: string, request: CreatedRequest) => void }) {
  const [file, setFile] = useState<File | undefined>();
  const [source, setSource] = useState('');
  const [target, setTarget] = useState('');
  const [problems, setProblems] = useState<{ file?: string; source?: string; target?: string }>({});
  // One key per request: a retry of the same request after a lost connection reuses it, so the API answers with
  // the job it already made instead of making a second one. Any change to the request takes a new key.
  const key = useRef(newKey());

  // True from the press that sends the request until it fails or the person changes the request.
  const submitting = useRef(false);

  const create = useMutation({
    mutationFn: () => createJob({ file: file as File, sourceLanguage: source, targetLanguage: target, idempotencyKey: key.current }),
    onError: () => {
      submitting.current = false;
    },
    onSuccess: ({ id }) => {
      // The key is NOT renewed here: until the person changes the request, this form is the request that made
      // this job, and a press of Translate while the page moves on must replay it, never make a second job.
      onCreated(id, { fileName: (file as File).name, sourceLanguage: source, targetLanguage: target });
    },
  });

  // Nothing may change once the request is in flight or the job was made.
  const locked = create.isPending || create.isSuccess;

  // The last pair this browser used, kept in IndexedDB, is offered again; a choice made meanwhile wins.
  useEffect(() => {
    let live = true;
    void recalledLanguages().then((languages) => {
      if (!live || languages === undefined) return;
      setSource((current) => (current === '' ? languages.sourceLanguage : current));
      setTarget((current) => (current === '' ? languages.targetLanguage : current));
    });
    return () => {
      live = false;
    };
  }, []);

  function change<T>(set: (value: T) => void) {
    return (value: T) => {
      key.current = newKey();
      submitting.current = false;
      setProblems({});
      set(value);
    };
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    // One request in flight, and none after the job was made: the page is moving to the job's own page.
    // A ref, not the mutation's state: two presses can arrive before the first one has rendered.
    if (submitting.current) return;
    const next: { file?: string; source?: string; target?: string } = {};
    if (file === undefined) next.file = 'Choose a document to translate.';
    if (source === '') next.source = 'Choose the language the document is written in.';
    if (target === '') next.target = 'Choose the language to translate into.';
    setProblems(next);
    if (Object.keys(next).length === 0) {
      submitting.current = true;
      create.mutate();
    }
  }

  return (
    <Form onSubmit={onSubmit} aria-label="New translation">
      <FileDropArea
        label="Choose a document"
        hint={FORMATS_HINT}
        accept={FILE_ACCEPT}
        file={file === undefined ? undefined : { name: file.name, size: file.size }}
        disabled={locked}
        onFiles={(files) => change(setFile)(files[0])}
      />
      {Object.keys(problems).length > 0 ? (
        // A role="alert" region: a screen reader announces it when the form is refused, without moving focus.
        <Alert severity="warning" code="form_incomplete" title="The form is not complete">
          {problems.file ?? 'Fix the fields marked below.'}
        </Alert>
      ) : null}
      <Stack direction="row">
        <Select
          label="Source language"
          name="sourceLanguage"
          value={source}
          options={[...SOURCE_OPTIONS]}
          error={problems.source}
          disabled={locked}
          onChange={(event) => change(setSource)(event.target.value)}
        />
        <Select
          label="Target language"
          name="targetLanguage"
          value={target}
          options={[...TARGET_OPTIONS]}
          error={problems.target}
          disabled={locked}
          onChange={(event) => change(setTarget)(event.target.value)}
        />
      </Stack>
      {create.isError ? <FailureAlert error={create.error} /> : null}
      {create.isError && isApiError(create.error) && create.error.status === 401 ? (
        <TextLink href={`${paths.signIn}?next=${encodeURIComponent(paths.home)}`}>Sign in again</TextLink>
      ) : null}
      <Button type="submit" loading={create.isPending} disabled={create.isSuccess}>
        Translate
      </Button>
    </Form>
  );
}
