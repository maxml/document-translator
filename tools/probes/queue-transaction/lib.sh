# lib.sh - helpers sourced by the probe run.sh scripts. Defines functions only.
# The caller creates and exports PROBE_STATE before sourcing and sets
# "trap pg_stop EXIT". The container is only ever stopped by its recorded id.

PG_IMAGE="${PG_IMAGE:-postgres:19}"

load_gate() {
  local label="$1" load rounds=0
  read -r load _ < /proc/loadavg
  echo "load: $load"
  while awk -v l="$load" 'BEGIN { exit !(l > 20) }'; do
    if [ "$rounds" -ge 60 ]; then
      echo "WARNING: load stayed above 20 for 10 minutes before: $label (timings below are load-affected)"
      break
    fi
    echo "load above 20, waiting 10s before: $label"
    sleep 10
    read -r load _ < /proc/loadavg
    rounds=$((rounds + 1))
  done
  return 0
}

probe_header() {
  echo "date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "node: $(node -v)"
  echo "npm: $(npm -v)"
  echo "docker: $(docker --version)"
  echo "postgres image: $PG_IMAGE"
  if ! docker image inspect "$PG_IMAGE" >/dev/null 2>&1; then
    if ! docker pull -q "$PG_IMAGE" >/dev/null; then
      echo "ERROR: docker pull failed for $PG_IMAGE"
      return 1
    fi
  fi
  echo "postgres image id: $(docker image inspect --format '{{.Id}}' "$PG_IMAGE")"
}

pg_start() {
  local id started port waited_from count
  load_gate "start postgres"
  if ! id=$(docker run -d --rm -e POSTGRES_PASSWORD=probe -e POSTGRES_DB=probe -p 127.0.0.1::5432 "$PG_IMAGE"); then
    echo "ERROR: docker run failed for $PG_IMAGE"
    return 1
  fi
  printf '%s\n' "$id" > "$PROBE_STATE/container-id"
  if ! started=$(docker inspect --type container -f '{{.State.StartedAt}}' "$id"); then
    echo "ERROR: cannot read StartedAt of the new container"
    return 1
  fi
  printf '%s\n' "$started" > "$PROBE_STATE/container-started"
  port=$(docker port "$id" 5432/tcp | awk 'NR == 1 { n = split($0, a, ":"); print a[n] }')
  if [ -z "$port" ]; then
    echo "ERROR: no published port for the container"
    return 1
  fi
  waited_from=$SECONDS
  while :; do
    count=$(docker logs "$id" 2>&1 | awk '/database system is ready to accept connections/ { n++ } END { print n + 0 }')
    if [ "$count" -ge 2 ] && docker exec "$id" pg_isready -U postgres -d probe >/dev/null 2>&1; then
      break
    fi
    if [ $((SECONDS - waited_from)) -ge 90 ]; then
      echo "ERROR: postgres not ready after 90 seconds"
      return 1
    fi
    sleep 1
  done
  PG_ID="$id"
  PG_PORT="$port"
  SUPER_URL="postgres://postgres:probe@127.0.0.1:$PG_PORT/probe"
  MIGRATOR_URL="postgres://probe_migrator:migrator@127.0.0.1:$PG_PORT/probe"
  APP_URL="postgres://probe_app:app@127.0.0.1:$PG_PORT/probe"
  export PG_ID PG_PORT SUPER_URL MIGRATOR_URL APP_URL
  echo "container: started, id recorded"
}

pg_stop() {
  local rc=$?
  local id="" started="" current=""
  if [ -n "${PROBE_STATE:-}" ] && [ -f "$PROBE_STATE/container-id" ]; then
    read -r id < "$PROBE_STATE/container-id" || true
    if [ -f "$PROBE_STATE/container-started" ]; then
      read -r started < "$PROBE_STATE/container-started" || true
    fi
    if [ -z "$id" ] || [ -z "$started" ]; then
      echo "container: record does not match, nothing stopped"
    elif ! current=$(docker inspect --type container -f '{{.State.StartedAt}}' "$id" 2>/dev/null); then
      echo "container: already gone"
    elif [ "$current" = "$started" ]; then
      if docker stop "$id" >/dev/null 2>&1; then
        echo "container: stopped by recorded id"
      else
        echo "container: docker stop failed for recorded id"
      fi
    else
      echo "container: record does not match, nothing stopped"
    fi
  else
    echo "container: no record, nothing stopped"
  fi
  if [ -n "${PROBE_STATE:-}" ]; then
    case "${PROBE_STATE##*/}" in
      probe.*) rm -rf "$PROBE_STATE" ;;
    esac
  fi
  return "$rc"
}

psql_as() {
  docker exec -i -e PGPASSWORD="$2" "$PG_ID" psql -U "$1" -d probe -v ON_ERROR_STOP=1 -q -f - < "$3"
}
