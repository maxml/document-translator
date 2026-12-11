-- Append-only ledger of reservation and settlement events.
CREATE TABLE ledger_events (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    job_id uuid NOT NULL,
    subject_id text NOT NULL,
    turn_index integer NOT NULL DEFAULT 0,
    stage text NOT NULL,
    attempt integer NOT NULL,
    event text NOT NULL,
    status text,
    error_code text,
    model text,
    estimated_cost_micros bigint NOT NULL DEFAULT 0,
    tokens_in bigint NOT NULL DEFAULT 0,
    tokens_out bigint NOT NULL DEFAULT 0,
    cost_micros bigint,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ledger_events_pkey PRIMARY KEY (id),
    CONSTRAINT ledger_events_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs (id) ON DELETE CASCADE,
    CONSTRAINT ledger_events_call_event_key UNIQUE (job_id, subject_id, turn_index, stage, attempt, event),
    CONSTRAINT ledger_events_event_check CHECK (event IN ('reserved', 'settled')),
    CONSTRAINT ledger_events_attempt_check CHECK (attempt >= 1 AND turn_index >= 0),
    CONSTRAINT ledger_events_amounts_check CHECK (estimated_cost_micros >= 0 AND tokens_in >= 0 AND tokens_out >= 0 AND (cost_micros IS NULL OR cost_micros >= 0)),
    CONSTRAINT ledger_events_shape_check CHECK ((event = 'reserved' AND status IS NULL AND cost_micros IS NULL) OR (event = 'settled' AND status IN ('success', 'error')))
);

REVOKE ALL ON ledger_events FROM PUBLIC;

-- The application role can append and read; a correction is a new row.
-- The migrator and the owner are not constrained by grants.
GRANT SELECT, INSERT ON ledger_events TO app;
