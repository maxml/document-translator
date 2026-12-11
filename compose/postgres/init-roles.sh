#!/bin/sh
# Runs once, at the first start of an empty data directory. Creates the two roles of the database
# layer with the passwords from the environment; the privileges of both are granted by the migration step.
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v migrator="$MIGRATOR_DB_USER" -v migrator_pw="$MIGRATOR_DB_PASSWORD" \
  -v app="$APP_DB_USER" -v app_pw="$APP_DB_PASSWORD" <<'SQL'
CREATE ROLE :"migrator" LOGIN PASSWORD :'migrator_pw';
CREATE ROLE :"app" LOGIN PASSWORD :'app_pw';
SQL
