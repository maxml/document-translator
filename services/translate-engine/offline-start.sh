#!/usr/bin/env bash
set -euo pipefail

# Starts the engine on an internal network and proves it works with no route out.
ENGINE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
SUFFIX="$(head -c 4 /dev/urandom | od -An -tx1 | tr -d ' \n')"
NET_NAME="translate-engine-offline-$SUFFIX"
ENGINE_NAME="$NET_NAME-engine"
IMAGE_TAG="translate-engine-offline:$SUFFIX"
HELPER_ID=""
ENGINE_ID=""
NET_ID=""
IMAGE_ID=""

fail() {
  echo "offline-start: $*" >&2
  exit 1
}

record_image() {
  IMAGE_ID="$(docker image inspect --format '{{.Id}}' "$IMAGE_TAG")"
}
record_network() {
  NET_ID="$(docker network create --internal "$NET_NAME")"
}
record_engine() {
  ENGINE_ID="$(docker run -d --network "$NET_ID" --name "$ENGINE_NAME" "$IMAGE_TAG")"
}
record_helper() {
  HELPER_ID="$(docker create --network "$NET_ID" --entrypoint python3 "$IMAGE_TAG" -c "$1")"
}

cleanup() {
  local rc=$?
  set +e
  if [[ -n "$HELPER_ID" ]]; then
    docker rm -f "$HELPER_ID" >/dev/null || echo "offline-start: cleanup failed for helper container $HELPER_ID" >&2
  fi
  if [[ -n "$ENGINE_ID" ]]; then
    docker rm -f "$ENGINE_ID" >/dev/null || echo "offline-start: cleanup failed for engine container $ENGINE_ID" >&2
  fi
  if [[ -n "$NET_ID" ]]; then
    docker network rm "$NET_ID" >/dev/null || echo "offline-start: cleanup failed for network $NET_ID" >&2
  fi
  if [[ -n "$IMAGE_ID" ]]; then
    # Untag only the tag this run created; the id may be shared with another build of the same layers.
    docker rmi "$IMAGE_TAG" >/dev/null || echo "offline-start: cleanup failed for image tag $IMAGE_TAG" >&2
  fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

engine_logs() {
  docker logs --tail 40 "$ENGINE_ID" >&2 2>&1 || true
}

wait_healthy() {
  local waited=0 status running
  while (( waited < 300 )); do
    status="$(docker inspect --format '{{.State.Health.Status}}' "$ENGINE_ID" 2>/dev/null || true)"
    if [[ "$status" == "healthy" ]]; then
      return 0
    fi
    running="$(docker inspect --format '{{.State.Running}}' "$ENGINE_ID" 2>/dev/null || echo false)"
    if [[ "$running" != "true" ]]; then
      engine_logs
      fail "engine container stopped before becoming healthy"
    fi
    sleep 2
    waited=$((waited + 2))
  done
  engine_logs
  fail "engine did not become healthy within 300 seconds"
}

check_healthcheck() {
  local hc addr host
  hc="$(docker inspect --format '{{json .Config.Healthcheck.Test}}' "$ENGINE_ID" 2>/dev/null || true)"
  if [[ -z "$hc" || "$hc" == "null" || "$hc" == '["NONE"]' ]]; then
    fail "engine has no usable health check"
  fi
  while IFS= read -r addr; do
    host="${addr#*://}"
    if [[ "$host" != "127.0.0.1" && "$host" != "localhost" ]]; then
      fail "health check calls a host other than the container itself: $addr"
    fi
  done < <(grep -oE 'https?://[^/:"[:space:],\\]*' <<< "$hc" || true)
}

docker build -t "$IMAGE_TAG" "$ENGINE_DIR" || fail "docker build failed"
record_image
record_network
record_engine
wait_healthy
if docker exec "$ENGINE_ID" python3 -c "import socket; s=socket.socket(); s.settimeout(5); s.connect(('1.1.1.1', 443))" >/dev/null 2>&1; then
  fail "engine container reached 1.1.1.1:443, the network is not isolated"
fi
logs="$(docker logs "$ENGINE_ID" 2>&1)"
if grep -qiE 'downloading|updating language models' <<< "$logs"; then
  fail "engine logs show a model download or update"
fi
check_healthcheck
read -r -d '' PY <<EOF || true
import json, sys, urllib.request
payload = {"q": "Good morning", "source": "en", "target": "de", "format": "text"}
req = urllib.request.Request("http://$ENGINE_NAME:5000/translate", data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"})
with urllib.request.urlopen(req, timeout=60) as resp:
    out = json.load(resp)
text = out.get("translatedText")
if not isinstance(text, str) or not text.strip():
    sys.exit(1)
print(text)
EOF
record_helper "$PY"
if ! docker start -a "$HELPER_ID"; then
  fail "translation request from the helper container failed"
fi
echo "offline start: ok"
