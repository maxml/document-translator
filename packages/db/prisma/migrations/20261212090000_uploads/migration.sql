-- Uploads: one row per stored upload of an account, written in the transaction that admits its job.
CREATE TABLE public.uploads (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'released',
  size bigint NOT NULL,
  content_sha256 text NOT NULL,
  detected_type text NOT NULL,
  storage_key text NOT NULL,
  -- the job this upload was admitted with; one upload per job, so a replay of a job reads its own upload
  job_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uploads_pkey PRIMARY KEY (id),
  CONSTRAINT uploads_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs (id),
  CONSTRAINT uploads_job_id_key UNIQUE (job_id),
  CONSTRAINT uploads_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts (id),
  CONSTRAINT uploads_state_check CHECK (state IN ('receiving', 'released', 'rejected')),
  CONSTRAINT uploads_size_check CHECK (size > 0),
  CONSTRAINT uploads_sha256_check CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT uploads_storage_key_check CHECK (storage_key ~ '^[0-9a-f]{32}$'),
  CONSTRAINT uploads_storage_key_key UNIQUE (storage_key)
);

CREATE INDEX uploads_account_sha_idx ON public.uploads (account_id, content_sha256);

DO $$
DECLARE
  v_app text := public.dt_app_role();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_app) THEN
    RAISE EXCEPTION 'application role "%" does not exist', v_app
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  EXECUTE format('REVOKE ALL ON public.uploads FROM PUBLIC, %I', v_app);
  EXECUTE format('GRANT SELECT, INSERT ON public.uploads TO %I', v_app);
END;
$$;
