-- Shared across accounts; these tables have no account or job id, and keys contain no account data.
CREATE TABLE public.translation_memo (
  key text NOT NULL,
  text text NOT NULL,
  hit_count integer DEFAULT 0 NOT NULL,
  last_hit_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT translation_memo_pkey PRIMARY KEY (key),
  CONSTRAINT translation_memo_hit_count_check CHECK (hit_count >= 0)
);
CREATE INDEX translation_memo_last_hit_at_idx ON public.translation_memo (last_hit_at);
CREATE TABLE public.translation_memo_claim (
  key text NOT NULL,
  claim_id text NOT NULL,
  item_id text NOT NULL,
  retry_count integer NOT NULL,
  lease_expires_at timestamptz NOT NULL,
  lead_ws text DEFAULT '' NOT NULL,
  trail_ws text DEFAULT '' NOT NULL,
  CONSTRAINT translation_memo_claim_pkey PRIMARY KEY (key),
  CONSTRAINT translation_memo_claim_retry_check CHECK (retry_count >= 0)
);
DO $$
DECLARE
  v_app text := public.dt_app_role();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_app) THEN
    RAISE EXCEPTION 'application role "%" does not exist', v_app
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  EXECUTE format('REVOKE ALL ON public.translation_memo, public.translation_memo_claim FROM PUBLIC, %I', v_app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.translation_memo, public.translation_memo_claim TO %I', v_app);
END;
$$;
