-- Core tables: jobs, documents, blocks, units, job_events

-- Translation jobs
CREATE TABLE jobs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL,
  idempotency_key text NOT NULL,
  state text NOT NULL DEFAULT 'received',
  error_code text,
  upload_content_hash text,
  youtube_video_id text,
  youtube_caption_kind text,
  source_language text,
  source_language_origin text,
  target_language text NOT NULL,
  improved_blocks integer NOT NULL DEFAULT 0,
  low_confidence boolean NOT NULL DEFAULT false,
  low_confidence_count integer NOT NULL DEFAULT 0,
  deadline_at timestamptz NOT NULL,
  -- last event number given to this job; only database functions change it
  event_seq integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT jobs_pkey PRIMARY KEY (id),
  CONSTRAINT jobs_account_id_idempotency_key_key UNIQUE (account_id, idempotency_key),
  CONSTRAINT jobs_state_check CHECK (
    state IN ('received', 'checking', 'queued', 'running', 'succeeded', 'failed', 'cancelled')
  ),
  CONSTRAINT jobs_failed_error_code_check CHECK (state <> 'failed' OR error_code IS NOT NULL),
  -- exactly one source
  CONSTRAINT jobs_source_kind_check CHECK ((upload_content_hash IS NOT NULL) <> (youtube_video_id IS NOT NULL)),
  CONSTRAINT jobs_youtube_caption_kind_check CHECK (
    (youtube_video_id IS NULL AND youtube_caption_kind IS NULL)
    OR (youtube_video_id IS NOT NULL AND youtube_caption_kind IS NOT NULL AND youtube_caption_kind IN ('manual', 'automatic'))
  ),
  CONSTRAINT jobs_source_language_origin_check CHECK (
    (source_language IS NULL AND source_language_origin IS NULL)
    OR (source_language IS NOT NULL AND source_language_origin IS NOT NULL AND source_language_origin IN ('user', 'detected'))
  ),
  CONSTRAINT jobs_counts_check CHECK (improved_blocks >= 0 AND low_confidence_count >= 0 AND event_seq >= 0)
);

-- One document per job
CREATE TABLE documents (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL,
  units_complete boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT documents_pkey PRIMARY KEY (id),
  CONSTRAINT documents_job_id_key UNIQUE (job_id),
  CONSTRAINT documents_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs (id) ON DELETE CASCADE
);

-- Source blocks of a document
CREATE TABLE blocks (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  position integer NOT NULL,
  kind text NOT NULL,
  source_text text NOT NULL,
  CONSTRAINT blocks_pkey PRIMARY KEY (id),
  CONSTRAINT blocks_document_id_position_key UNIQUE (document_id, position),
  CONSTRAINT blocks_document_id_fkey FOREIGN KEY (document_id) REFERENCES documents (id) ON DELETE CASCADE,
  CONSTRAINT blocks_position_check CHECK (position >= 0)
);

-- Translation units of a document
CREATE TABLE units (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  position integer NOT NULL,
  state text NOT NULL DEFAULT 'pending',
  failure_count integer NOT NULL DEFAULT 0,
  delivery_count integer NOT NULL DEFAULT 0,
  dead_reason text,
  text_source text,
  CONSTRAINT units_pkey PRIMARY KEY (id),
  CONSTRAINT units_document_id_position_key UNIQUE (document_id, position),
  CONSTRAINT units_document_id_fkey FOREIGN KEY (document_id) REFERENCES documents (id) ON DELETE CASCADE,
  CONSTRAINT units_position_check CHECK (position >= 0),
  CONSTRAINT units_state_check CHECK (state IN ('pending', 'running', 'done', 'dead')),
  CONSTRAINT units_counts_check CHECK (failure_count >= 0 AND delivery_count >= 0),
  CONSTRAINT units_dead_reason_check CHECK (state <> 'dead' OR dead_reason IS NOT NULL),
  CONSTRAINT units_text_source_check CHECK (text_source IS NULL OR text_source IN ('engine', 'memo', 'shared_call'))
);

-- Job event log
CREATE TABLE job_events (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL,
  seq integer NOT NULL,
  kind text NOT NULL,
  state text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT job_events_pkey PRIMARY KEY (id),
  CONSTRAINT job_events_job_id_seq_key UNIQUE (job_id, seq),
  CONSTRAINT job_events_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs (id) ON DELETE CASCADE,
  CONSTRAINT job_events_seq_check CHECK (seq >= 1),
  CONSTRAINT job_events_state_check CHECK (state IS NULL OR state IN ('received', 'checking', 'queued', 'running', 'succeeded', 'failed', 'cancelled'))
);

-- Reaper reads live jobs by deadline
CREATE INDEX jobs_deadline_at_idx ON jobs (deadline_at)
  WHERE state IN ('received', 'checking', 'queued', 'running');
