-- Run once as the superuser postgres against database probe.
-- Migrator role: owns all objects and runs DDL.
create role probe_migrator login password 'migrator';
-- Application role: least privilege.
create role probe_app login password 'app';
-- The migrator owns the database.
alter database probe owner to probe_migrator;
-- The migrator owns the public schema.
alter schema public owner to probe_migrator;
-- Nobody else gets default access to the public schema.
revoke all on schema public from public;
-- The application role may look up objects in the public schema.
grant usage on schema public to probe_app;
