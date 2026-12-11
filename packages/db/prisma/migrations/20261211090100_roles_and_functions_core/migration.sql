-- Privileges for the application role and the two core functions (append_job_event, transition_job).

-- PART 1: privileges of the application role (read/write rows, no schema changes)
DO $$
DECLARE
  v_app text := coalesce(nullif(current_setting('dt.app_role', true), ''), 'app');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_app) THEN
    RAISE EXCEPTION 'application role "%" does not exist', v_app
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  EXECUTE 'REVOKE ALL ON SCHEMA public FROM PUBLIC';
  EXECUTE format('REVOKE ALL ON SCHEMA public FROM %I', v_app);
  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', v_app);
  EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC';
  EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', v_app);

  -- jobs: no DELETE; state and event_seq are never written directly by the application role
  EXECUTE format('GRANT SELECT ON public.jobs TO %I', v_app);
  EXECUTE format('GRANT INSERT (
    id, account_id, idempotency_key, state, error_code, upload_content_hash,
    youtube_video_id, youtube_caption_kind, source_language,
    source_language_origin, target_language, improved_blocks, low_confidence,
    low_confidence_count, deadline_at, created_at
  ) ON public.jobs TO %I', v_app);
  EXECUTE format('GRANT UPDATE (
    account_id, idempotency_key, error_code, upload_content_hash,
    youtube_video_id, youtube_caption_kind, source_language,
    source_language_origin, target_language, improved_blocks, low_confidence,
    low_confidence_count, deadline_at
  ) ON public.jobs TO %I', v_app);

  -- plain data tables
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.documents TO %I', v_app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.blocks TO %I', v_app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.units TO %I', v_app);

  -- job_events: read only; rows are appended by the functions below
  EXECUTE format('GRANT SELECT ON public.job_events TO %I', v_app);
END;
$$;

-- PART 2a: append_job_event
CREATE FUNCTION public.append_job_event(
  p_job_id uuid,
  p_kind text,
  p_payload jsonb DEFAULT '{}'::jsonb
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_seq integer;
BEGIN
  IF p_kind IS NULL OR btrim(p_kind) = '' THEN
    RAISE EXCEPTION 'event kind is required' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'state_changed' THEN
    RAISE EXCEPTION 'kind state_changed is written only by transition_job'
      USING ERRCODE = '42501';
  END IF;

  -- The row lock serialises appenders of one job until the transaction ends
  UPDATE public.jobs
     SET event_seq = event_seq + 1
   WHERE id = p_job_id
     AND state NOT IN ('succeeded', 'failed', 'cancelled')
   RETURNING event_seq INTO v_seq;
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM public.jobs WHERE id = p_job_id) THEN
      RAISE EXCEPTION 'job %: no event after a terminal state', p_job_id
        USING ERRCODE = '55000';
    END IF;
    RAISE EXCEPTION 'job % not found', p_job_id USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.job_events (job_id, seq, kind, payload)
  VALUES (p_job_id, v_seq, p_kind, coalesce(p_payload, '{}'::jsonb));
  RETURN v_seq;
END;
$$;
REVOKE ALL ON FUNCTION public.append_job_event(uuid, text, jsonb) FROM PUBLIC;

-- PART 2b: transition_job
CREATE FUNCTION public.transition_job(
  p_job_id uuid,
  p_to text,
  p_error_code text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_from text;
  v_seq integer;
BEGIN
  -- Row lock: racing writers take turns and the second sees the new state
  SELECT state INTO v_from
    FROM public.jobs
   WHERE id = p_job_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'job % not found', p_job_id USING ERRCODE = 'P0002';
  END IF;

  -- The only allowed moves; terminal states have no entry
  IF NOT EXISTS (
    SELECT 1
      FROM (VALUES
        ('received', 'checking'), ('received', 'failed'), ('received', 'cancelled'),
        ('checking', 'queued'), ('checking', 'failed'), ('checking', 'cancelled'),
        ('queued', 'running'), ('queued', 'failed'), ('queued', 'cancelled'),
        ('running', 'succeeded'), ('running', 'failed'), ('running', 'cancelled')
      ) AS t(f, t)
     WHERE t.f = v_from AND t.t = p_to
  ) THEN
    RAISE EXCEPTION 'job %: transition % -> % is not allowed', p_job_id, v_from, p_to
      USING ERRCODE = '55000';
  END IF;

  IF p_to = 'failed' AND (p_error_code IS NULL OR btrim(p_error_code) = '') THEN
    RAISE EXCEPTION 'job %: error_code is required (non-empty) when failing', p_job_id
      USING ERRCODE = '22023';
  END IF;
  IF p_to <> 'failed' AND p_error_code IS NOT NULL THEN
    RAISE EXCEPTION 'job %: error_code is only allowed when failing', p_job_id
      USING ERRCODE = '22023';
  END IF;

  -- State change and event sequence step in one UPDATE
  UPDATE public.jobs
     SET state = p_to,
         error_code = CASE WHEN p_to = 'failed' THEN p_error_code ELSE error_code END,
         event_seq = event_seq + 1
   WHERE id = p_job_id
   RETURNING event_seq INTO v_seq;

  INSERT INTO public.job_events (job_id, seq, kind, state, payload)
  VALUES (p_job_id, v_seq, 'state_changed', p_to, jsonb_build_object('from', v_from));
END;
$$;
REVOKE ALL ON FUNCTION public.transition_job(uuid, text, text) FROM PUBLIC;

-- PART 3: function grants for the application role
DO $$
DECLARE
  v_app text := coalesce(nullif(current_setting('dt.app_role', true), ''), 'app');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_app) THEN
    RAISE EXCEPTION 'application role "%" does not exist', v_app
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  EXECUTE format('GRANT EXECUTE ON FUNCTION public.append_job_event(uuid, text, jsonb) TO %I', v_app);
  EXECUTE format('GRANT EXECUTE ON FUNCTION public.transition_job(uuid, text, text) TO %I', v_app);
END;
$$;
