-- Which strings a PDF job kept in the source language: their source text, read by the status of the job for its owner.
-- The application role already has full access to documents, so no grant changes.

ALTER TABLE documents
  -- {"items": [{"text": ..., "truncated": ...}], "omitted": n}: at most 100 items, the strings past them counted in
  -- "omitted"; NULL while no PDF run has stored its output (and for every Markdown job)
  ADD COLUMN kept_source jsonb;

ALTER TABLE documents
  ADD CONSTRAINT documents_kept_source_check CHECK (
    kept_source IS NULL OR (
      jsonb_typeof(kept_source) = 'object'
      AND jsonb_typeof(kept_source -> 'items') = 'array'
      AND jsonb_array_length(kept_source -> 'items') <= 100
      AND jsonb_typeof(kept_source -> 'omitted') = 'number'
      AND (kept_source ->> 'omitted')::numeric >= 0
    )
  );
