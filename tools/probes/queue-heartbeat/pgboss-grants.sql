-- Run as probe_migrator after pg-boss has created its schema.
-- These are the privileges the application role needs on the queue's own schema, found by a measured ladder.
-- EXECUTE on the schema's functions comes from the default PUBLIC grant and needs no statement.
-- The application role has no CREATE on schema pgboss, so it cannot migrate.
grant usage on schema pgboss to probe_app;
grant select, insert, update, delete on all tables in schema pgboss to probe_app;
-- Queues created later by the migrator add tables to the schema; they get the same privileges.
alter default privileges for role probe_migrator in schema pgboss grant select, insert, update, delete on tables to probe_app;
