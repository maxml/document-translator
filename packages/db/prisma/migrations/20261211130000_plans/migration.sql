-- Part 1: catalog of account plans with the limits of each plan.
CREATE TABLE public.plans (
  name text NOT NULL,
  max_pdf_bytes bigint NOT NULL,
  max_text_bytes bigint NOT NULL,
  max_pdf_pages integer NOT NULL,
  max_translations_at_once integer NOT NULL,
  CONSTRAINT plans_pkey PRIMARY KEY (name),
  CONSTRAINT plans_max_pdf_bytes_check CHECK (max_pdf_bytes > 0),
  CONSTRAINT plans_max_text_bytes_check CHECK (max_text_bytes > 0),
  CONSTRAINT plans_max_pdf_pages_check CHECK (max_pdf_pages > 0),
  CONSTRAINT plans_max_translations_at_once_check CHECK (max_translations_at_once > 0)
);

-- Seed the free plan; a re-run never changes or re-inserts the row.
INSERT INTO public.plans (name, max_pdf_bytes, max_text_bytes, max_pdf_pages, max_translations_at_once)
VALUES ('free', 26214400, 170000, 400, 2)
ON CONFLICT (name) DO NOTHING;

-- Part 2: the plan of an account (defaults to free, must reference an existing plan).
ALTER TABLE public.accounts
  ADD COLUMN plan_name text DEFAULT 'free' NOT NULL,
  ADD CONSTRAINT accounts_plan_name_fkey FOREIGN KEY (plan_name) REFERENCES public.plans (name);

CREATE INDEX accounts_plan_name_idx ON public.accounts (plan_name);

-- Part 3: the limits a job was accepted under.
CREATE TABLE public.job_limits (
  job_id uuid NOT NULL,
  max_pdf_bytes bigint NOT NULL,
  max_text_bytes bigint NOT NULL,
  max_pdf_pages integer NOT NULL,
  max_translations_at_once integer NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT job_limits_pkey PRIMARY KEY (job_id),
  CONSTRAINT job_limits_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs (id)
);

-- Part 4: privileges of the application role (read plans, insert-only job limits).
DO $$
DECLARE
  v_app text := public.dt_app_role();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_app) THEN
    RAISE EXCEPTION 'application role "%" does not exist', v_app
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  EXECUTE format('REVOKE ALL ON public.plans, public.job_limits FROM PUBLIC, %I', v_app);
  EXECUTE format('GRANT SELECT ON public.plans TO %I', v_app);
  EXECUTE format('GRANT SELECT, INSERT ON public.job_limits TO %I', v_app);
END;
$$;

-- Part 5: lock of the account row used by admission (the application role cannot UPDATE accounts).
CREATE FUNCTION public.lock_account_for_admission(p_account_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM 1 FROM public.accounts WHERE id = p_account_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'account % not found', p_account_id USING ERRCODE = 'P0002';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.lock_account_for_admission(uuid) FROM PUBLIC;

-- Allow the application role to call the lock function.
DO $$
DECLARE
  v_app text := public.dt_app_role();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_app) THEN
    RAISE EXCEPTION 'application role "%" does not exist', v_app
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  EXECUTE format('GRANT EXECUTE ON FUNCTION public.lock_account_for_admission(uuid) TO %I', v_app);
END;
$$;
