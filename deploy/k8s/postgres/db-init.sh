#!/bin/sh
# db-init Job: creates or updates the read-only login viz_web of the viz-web
# server (docs/design/viewer.md > Read-only database user), member of the
# NOLOGIN role trajectory_reader whose SELECT grants come from store's
# migration V3. Same SQL as the compose db-init service. It waits until store
# has run V3 (the role exists), so viz_web always gets the grants.
# The password reaches psql as a variable (quoted with %L), never in argv.
set -eu

tries=0
until [ "$(psql -X -At -c "SELECT 1 FROM pg_roles WHERE rolname = 'trajectory_reader'" 2>/dev/null)" = "1" ]; do
  tries=$((tries + 1))
  if [ "$tries" -ge 120 ]; then
    echo "role trajectory_reader missing after 120 tries: has store run its migration V3?" >&2
    exit 1
  fi
  sleep 5
done

psql -X -q -v ON_ERROR_STOP=1 -v "pw=$VIZ_WEB_DB_PASSWORD" <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'viz_web') THEN
    CREATE ROLE viz_web LOGIN;
  END IF;
END
$$;
SELECT format('ALTER ROLE viz_web WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE INHERIT PASSWORD %L', :'pw') \gexec
GRANT trajectory_reader TO viz_web WITH INHERIT TRUE;
SQL
echo "role viz_web ready (member of trajectory_reader)"
