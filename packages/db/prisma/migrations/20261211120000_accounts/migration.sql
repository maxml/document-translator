-- Accounts and server-side sessions.

CREATE TABLE public.accounts (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  email text NOT NULL,
  password_hash text NOT NULL,
  role text DEFAULT 'user' NOT NULL,
  blocked_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT accounts_pkey PRIMARY KEY (id),
  CONSTRAINT accounts_role_check CHECK (role IN ('user', 'admin'))
);

CREATE UNIQUE INDEX accounts_email_lower_key ON public.accounts (lower(email));

CREATE TABLE public.sessions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  token_hash text NOT NULL,
  account_id uuid NOT NULL,
  audience text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT sessions_pkey PRIMARY KEY (id),
  CONSTRAINT sessions_token_hash_key UNIQUE (token_hash),
  CONSTRAINT sessions_audience_check CHECK (audience IN ('user', 'admin')),
  CONSTRAINT sessions_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts (id)
);

CREATE INDEX sessions_account_id_idx ON public.sessions (account_id);

ALTER TABLE public.jobs
  ADD CONSTRAINT jobs_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts (id);

-- Limit app to the operations needed by authentication.
DO $$
DECLARE
  v_app text := public.dt_app_role();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_app) THEN
    RAISE EXCEPTION 'application role "%" does not exist', v_app
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  EXECUTE format('REVOKE ALL ON public.accounts, public.sessions FROM PUBLIC, %I', v_app);
  EXECUTE format('GRANT SELECT ON public.accounts TO %I', v_app);
  EXECUTE format('GRANT INSERT (id, email, password_hash, created_at) ON public.accounts TO %I', v_app);
  EXECUTE format('GRANT SELECT, INSERT, DELETE ON public.sessions TO %I', v_app);
END;
$$;

-- Serialize first-administrator creation.
CREATE FUNCTION public.create_first_admin(
  p_email text,
  p_password_hash text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('public.create_first_admin'));

  IF EXISTS (
    SELECT 1 FROM public.accounts WHERE role = 'admin'
  ) THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.accounts (email, password_hash, role)
  VALUES (lower(btrim(p_email)), p_password_hash, 'admin')
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    RAISE EXCEPTION 'first_admin_email_taken' USING ERRCODE = 'P0001';
  END IF;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_first_admin(text, text) FROM PUBLIC;
DO $$
DECLARE
  v_app text := public.dt_app_role();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_app) THEN
    RAISE EXCEPTION 'application role "%" does not exist', v_app
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  EXECUTE format('GRANT EXECUTE ON FUNCTION public.create_first_admin(text, text) TO %I', v_app);
END;
$$;
