-- Keep error codes consistent with job state.
ALTER TABLE public.jobs
    ADD CONSTRAINT jobs_error_code_state_check
    CHECK ((state = 'failed' AND error_code IS NOT NULL AND btrim(error_code) <> '') OR (state <> 'failed' AND error_code IS NULL));
ALTER TABLE public.job_events
    ADD CONSTRAINT job_events_state_kind_check
    CHECK ((kind = 'state_changed') = (state IS NOT NULL));

-- Only move deadlines earlier while a job is active.
CREATE FUNCTION public.narrow_job_deadline(p_job_id uuid, p_at timestamptz)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    UPDATE public.jobs
    SET deadline_at = p_at
    WHERE id = p_job_id
      AND state NOT IN ('succeeded', 'failed', 'cancelled')
      AND p_at IS NOT NULL
      AND p_at < deadline_at;
END;
$$;
REVOKE ALL ON FUNCTION public.narrow_job_deadline(uuid, timestamptz) FROM PUBLIC;

-- Restrict direct updates to guarded job fields.
CREATE FUNCTION public.jobs_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_owner name;
BEGIN
    SELECT pg_catalog.pg_get_userbyid(c.relowner)
    INTO v_owner
    FROM pg_catalog.pg_class AS c
    WHERE c.oid = TG_RELID;

    IF current_user = v_owner THEN
        RETURN NEW;
    END IF;

    IF NEW.state IS DISTINCT FROM OLD.state
       OR NEW.event_seq IS DISTINCT FROM OLD.event_seq THEN
        RAISE EXCEPTION 'jobs.state and jobs.event_seq change only through transition_job and append_job_event'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.error_code IS DISTINCT FROM OLD.error_code THEN
        RAISE EXCEPTION 'jobs.error_code changes only through transition_job'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.deadline_at IS NOT NULL THEN
        NEW.deadline_at := OLD.deadline_at;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.jobs_guard_update() FROM PUBLIC;

CREATE TRIGGER jobs_guard_update
BEFORE UPDATE ON public.jobs
FOR EACH ROW
EXECUTE FUNCTION public.jobs_guard_update();

-- Add an initial event for directly inserted non-received jobs.
CREATE FUNCTION public.jobs_after_insert_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    v_owner name;
BEGIN
    SELECT pg_catalog.pg_get_userbyid(c.relowner)
    INTO v_owner
    FROM pg_catalog.pg_class AS c
    WHERE c.oid = TG_RELID;

    IF session_user = v_owner THEN
        RETURN NULL;
    END IF;

    IF NEW.state <> 'received' THEN
        UPDATE public.jobs
        SET event_seq = 1
        WHERE id = NEW.id;

        INSERT INTO public.job_events (job_id, seq, kind, state, payload)
        VALUES (NEW.id, 1, 'state_changed', NEW.state, jsonb_build_object('from', NULL::text));
    END IF;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.jobs_after_insert_event() FROM PUBLIC;

CREATE TRIGGER jobs_after_insert_event
AFTER INSERT ON public.jobs
FOR EACH ROW
EXECUTE FUNCTION public.jobs_after_insert_event();

DO $$
DECLARE
    v_app text;
BEGIN
    v_app := coalesce(nullif(current_setting('dt.app_role', true), ''), 'app');
    IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles
        WHERE rolname = v_app
    ) THEN
        RAISE EXCEPTION 'application role "%" does not exist', v_app
            USING ERRCODE = 'invalid_parameter_value';
    END IF;
    EXECUTE format(
        'GRANT EXECUTE ON FUNCTION public.narrow_job_deadline(uuid, timestamptz) TO %I',
        v_app
    );
END
$$;
