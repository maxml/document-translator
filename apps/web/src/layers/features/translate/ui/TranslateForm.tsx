'use client';

import { useMutation } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { Alert, Button, FileDropArea, Form, Select, Stack } from '@document-translator/ui';
import { createJob } from '@/layers/shared/api';
import { FailureAlert } from '@/layers/shared/ui';
import { FILE_ACCEPT, FORMATS_HINT, SOURCE_OPTIONS, TARGET_OPTIONS } from '../model/options';

function newKey(): string {
  return globalThis.crypto.randomUUID();
}

export function TranslateForm({ onCreated }: { onCreated: (jobId: string) => void }) {
  const [file, setFile] = useState<File | undefined>();
  const [source, setSource] = useState('');
  const [target, setTarget] = useState('');
  const [problems, setProblems] = useState<{ file?: string; target?: string }>({});
  // One key per request: a retry of the same request after a lost connection reuses it, so the API answers with
  // the job it already made instead of making a second one. Any change to the request takes a new key.
  const key = useRef(newKey());

  const create = useMutation({
    mutationFn: () => createJob({ file: file as File, sourceLanguage: source, targetLanguage: target, idempotencyKey: key.current }),
    onSuccess: ({ id }) => {
      key.current = newKey();
      onCreated(id);
    },
  });

  function change<T>(set: (value: T) => void) {
    return (value: T) => {
      key.current = newKey();
      setProblems({});
      set(value);
    };
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const next: { file?: string; target?: string } = {};
    if (file === undefined) next.file = 'Choose a file to translate.';
    if (target === '') next.target = 'Choose the language to translate into.';
    setProblems(next);
    if (Object.keys(next).length === 0) create.mutate();
  }

  return (
    <Form onSubmit={onSubmit} aria-label="New translation">
      <FileDropArea
        label="Choose a file to translate"
        hint={FORMATS_HINT}
        accept={FILE_ACCEPT}
        file={file === undefined ? undefined : { name: file.name, size: file.size }}
        disabled={create.isPending}
        onFiles={(files) => change(setFile)(files[0])}
      />
      {problems.file ? (
        <Alert severity="warning" code="file_missing" title={problems.file} />
      ) : null}
      <Stack direction="row">
        <Select
          label="Source language"
          name="sourceLanguage"
          value={source}
          options={[...SOURCE_OPTIONS]}
          disabled={create.isPending}
          onChange={(event) => change(setSource)(event.target.value)}
        />
        <Select
          label="Target language"
          name="targetLanguage"
          value={target}
          options={[...TARGET_OPTIONS]}
          error={problems.target}
          disabled={create.isPending}
          onChange={(event) => change(setTarget)(event.target.value)}
        />
      </Stack>
      {create.isError ? <FailureAlert error={create.error} /> : null}
      <Button type="submit" loading={create.isPending}>
        Translate
      </Button>
    </Form>
  );
}
