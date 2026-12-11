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
REVOKE ALL ON public.accounts, public.sessions FROM PUBLIC, app;

GRANT SELECT ON public.accounts TO app;
GRANT INSERT (
  id, email, password_hash, created_at
) ON public.accounts TO app;
GRANT SELECT, INSERT, DELETE ON public.sessions TO app;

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

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_first_admin(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_first_admin(text, text) TO app;
