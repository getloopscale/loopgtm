#!/bin/sh
# Runs once, when the loopmem-db volume is created (docker-entrypoint-initdb.d), as the superuser.
# loopmem refuses to serve requests as a role row level security does not bind, so:
#   loopmem         owns the database and runs the migrations, not a superuser
#   loopmem_app     serves requests, bound by the policies the migrations grant
#   loopmem_worker  runs the jobs that cross workspaces through named policies
# The migrations grant the privileges, which is why the roles exist before the first start.
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v owner_pw="$LOOPMEM_OWNER_PASSWORD" \
  -v app_pw="$LOOPMEM_APP_PASSWORD" \
  -v worker_pw="$LOOPMEM_WORKER_PASSWORD" <<'SQL'
CREATE ROLE loopmem LOGIN PASSWORD :'owner_pw' NOSUPERUSER NOBYPASSRLS;
CREATE ROLE loopmem_app LOGIN PASSWORD :'app_pw' NOSUPERUSER NOBYPASSRLS;
CREATE ROLE loopmem_worker LOGIN PASSWORD :'worker_pw' NOSUPERUSER NOBYPASSRLS;
CREATE DATABASE loopmem OWNER loopmem;
\c loopmem
CREATE EXTENSION IF NOT EXISTS vector;
ALTER SCHEMA public OWNER TO loopmem;
SQL
