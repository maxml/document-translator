-- Run as probe_migrator against database probe.

-- A call is identified by job, subject, stage and attempt number.
-- The unique key is per call and event, so two attempts never collide.
create table public.ledger (
  id         bigserial primary key,
  job_id     uuid not null,
  subject    text not null,
  stage      text not null,
  attempt    integer not null check (attempt >= 0),
  event      text not null check (event in ('reserved', 'settled', 'failed', 'unknown')),
  detail     jsonb,
  created_at timestamptz not null default now(),
  constraint ledger_call_event_key unique (job_id, subject, stage, attempt, event)
);

-- One stored result per request hash.
create table public.memo (
  request_hash text primary key,
  stage        text not null,
  result       jsonb not null,
  created_at   timestamptz not null default now()
);

-- A call that was reserved and never settled; the outcome of the external call is unknown.
create view public.ledger_open_reservations as
select r.job_id, r.subject, r.stage, r.attempt, r.created_at as reserved_at
from public.ledger r
where r.event = 'reserved'
  and not exists (
    select 1
    from public.ledger s
    where s.job_id = r.job_id
      and s.subject = r.subject
      and s.stage = r.stage
      and s.attempt = r.attempt
      and s.event in ('settled', 'failed', 'unknown')
  );

-- The application role holds INSERT and SELECT on the ledger and nothing else
-- (no UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER).
revoke all on all tables in schema public from public;
grant select, insert on public.ledger to probe_app;
grant usage, select on sequence public.ledger_id_seq to probe_app;
grant select, insert on public.memo to probe_app;
grant select on public.ledger_open_reservations to probe_app;
