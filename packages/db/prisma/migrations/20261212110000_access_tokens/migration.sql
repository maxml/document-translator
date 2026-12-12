-- Personal access tokens: a bearer credential for the MCP door and the job routes. Only the SHA-256 of a token is stored.

CREATE TABLE public.access_tokens (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  account_id uuid NOT NULL,
  token_hash text NOT NULL,
  -- the first characters of the token, shown in the list so a person can tell tokens apart; not enough to use it
  prefix text NOT NULL,
  name text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT access_tokens_pkey PRIMARY KEY (id),
  CONSTRAINT access_tokens_token_hash_key UNIQUE (token_hash),
  CONSTRAINT access_tokens_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts (id)
);

CREATE INDEX access_tokens_account_id_idx ON public.access_tokens (account_id);

DO $$
DECLARE
  v_app text := public.dt_app_role();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_app) THEN
    RAISE EXCEPTION 'application role "%" does not exist', v_app
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  EXECUTE format('REVOKE ALL ON public.access_tokens FROM PUBLIC, %I', v_app);
  -- A token is created and revoked; its hash, owner and expiry never change.
  EXECUTE format('GRANT SELECT, INSERT ON public.access_tokens TO %I', v_app);
  EXECUTE format('GRANT UPDATE (revoked_at) ON public.access_tokens TO %I', v_app);
END;
$$;
