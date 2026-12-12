-- Improvement stage: the stored turns of an agent run, one record per improved unit, and the text source `improved`.

ALTER TABLE units DROP CONSTRAINT units_text_source_check;
ALTER TABLE units
  ADD CONSTRAINT units_text_source_check CHECK (text_source IS NULL OR text_source IN ('engine', 'memo', 'shared_call', 'improved'));

-- Every model turn that was paid for, stored in the fenced write that settles its ledger call. A delivery that comes
-- again replays these rows and asks the provider only for the first turn that has no row.
CREATE TABLE improve_turns (
  job_id uuid NOT NULL,
  subject_id text NOT NULL,
  turn_index integer NOT NULL,
  answer jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT improve_turns_pkey PRIMARY KEY (job_id, subject_id, turn_index),
  CONSTRAINT improve_turns_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs (id) ON DELETE CASCADE,
  CONSTRAINT improve_turns_turn_check CHECK (turn_index >= 0)
);

-- What the improvement stage did with one unit: why it was flagged, what the engine said, and how it ended.
CREATE TABLE improvements (
  job_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  reason text NOT NULL,
  engine_text text NOT NULL,
  outcome text NOT NULL,
  improved_text text,
  note text,
  turns integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT improvements_pkey PRIMARY KEY (job_id, unit_id),
  CONSTRAINT improvements_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs (id) ON DELETE CASCADE,
  CONSTRAINT improvements_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES units (id) ON DELETE CASCADE,
  CONSTRAINT improvements_outcome_check CHECK (outcome IN ('improved', 'kept_engine', 'skipped')),
  CONSTRAINT improvements_text_check CHECK ((outcome = 'improved') = (improved_text IS NOT NULL)),
  CONSTRAINT improvements_turns_check CHECK (turns >= 0)
);

DO $$
DECLARE
  v_app text := public.dt_app_role();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_app) THEN
    RAISE EXCEPTION 'application role "%" does not exist', v_app
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  EXECUTE format('REVOKE ALL ON public.improve_turns, public.improvements FROM PUBLIC, %I', v_app);
  EXECUTE format('GRANT SELECT, INSERT ON public.improve_turns, public.improvements TO %I', v_app);
END;
$$;
