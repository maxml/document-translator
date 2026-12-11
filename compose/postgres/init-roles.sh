#!/bin/sh
# Runs once, at the first start of an empty data directory. Creates the two roles of the database
# layer with the passwords from the environment; the migrator owns the database and its public schema,
# and the grants of the app role come from the migration step.
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v dbname="$POSTGRES_DB" \
  -v migrator="$MIGRATOR_DB_USER" -v migrator_pw="$MIGRATOR_DB_PASSWORD" \
  -v app="$APP_DB_USER" -v app_pw="$APP_DB_PASSWORD" <<'SQL'
CREATE ROLE :"migrator" LOGIN PASSWORD :'migrator_pw';
CREATE ROLE :"app" LOGIN PASSWORD :'app_pw';
ALTER DATABASE :"dbname" OWNER TO :"migrator";
ALTER SCHEMA public OWNER TO :"migrator";
-- PostgreSQL 16 lets a role end another role's sessions only with the privileges of that role (INHERIT TRUE)
-- or of pg_signal_backend, which reaches every non-superuser session. Membership in app alone is the
-- narrower grant: the migrator can end app sessions and nobody else's, and SET FALSE keeps it from
-- switching to app. The app role gains nothing.
GRANT :"app" TO :"migrator" WITH INHERIT TRUE, SET FALSE;
SQL
