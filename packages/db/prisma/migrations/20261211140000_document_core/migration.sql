-- Internal document structure: what a stored Document keeps besides the position, kind and source text.
-- Each column maps to one field of the document-model package (packages/document-model/src/persist.ts).

ALTER TABLE documents
  ADD COLUMN meta jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE blocks
  -- the content derived block id of the document model; unique inside a document
  ADD COLUMN block_key text NOT NULL DEFAULT gen_random_uuid()::text,
  -- opaque to everything except the format adapter that wrote it
  ADD COLUMN locator jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN timing jsonb,
  ADD COLUMN protected_spans jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- target language -> translated text; the source text is never touched
  ADD COLUMN translations jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE blocks
  ADD CONSTRAINT blocks_document_id_block_key_key UNIQUE (document_id, block_key),
  ADD CONSTRAINT blocks_kind_check CHECK (
    kind IN ('heading', 'paragraph', 'list_item', 'table_cell', 'code', 'caption_segment', 'other')
  ),
  ADD CONSTRAINT blocks_translations_object_check CHECK (jsonb_typeof(translations) = 'object'),
  ADD CONSTRAINT blocks_spans_array_check CHECK (jsonb_typeof(protected_spans) = 'array'),
  ADD CONSTRAINT blocks_code_untranslated_check CHECK (kind <> 'code' OR translations = '{}'::jsonb);
