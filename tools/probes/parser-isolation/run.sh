#!/usr/bin/env bash
# Contained rows and reap rows against one locked-down compose service. Needs docker with the compose plugin and node.
# The container, its network and the image are removed by the ids recorded here, never by name.
set -u
here=$(cd "$(dirname "$0")" && pwd)
run_id="r$$-$(date +%s)" # project name and image tag of this run: two runs at once never share a container, network or image
export PROBE_RUN="$run_id"
compose=(docker compose -p "dt-pi-$run_id" -f "$here/compose.yml")
cid=""; netids=""; imgid=""

cleanup() {
  [ -n "$cid" ] && docker rm -f "$cid" >/dev/null 2>&1
  for n in $netids; do docker network rm "$n" >/dev/null 2>&1; done
  [ -n "$imgid" ] && docker rmi "$imgid" >/dev/null 2>&1
  return 0
}
trap cleanup EXIT

timeout 600 "${compose[@]}" build --quiet >/dev/null || { echo "image build failed"; exit 1; }
imgid=$(docker images -q "dt-parser-isolation-probe:$run_id")
timeout 120 "${compose[@]}" up -d --no-build >/dev/null 2>&1 || { echo "service did not start"; exit 1; }
cid=$("${compose[@]}" ps -q parser)
[ -n "$cid" ] || { echo "no container id"; exit 1; }
netids=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.NetworkID}} {{end}}' "$cid")

echo "service: read-only root, all capabilities dropped, no-new-privileges, user 65534, 64 processes, 256 MiB, internal network, no docker socket"
docker inspect -f 'inspect: ReadonlyRootfs={{.HostConfig.ReadonlyRootfs}} CapDrop={{.HostConfig.CapDrop}} SecurityOpt={{.HostConfig.SecurityOpt}} User={{.Config.User}} PidsLimit={{.HostConfig.PidsLimit}} Memory={{.HostConfig.Memory}} BindMountsAndVolumes={{len .Mounts}}' "$cid"
for _ in $(seq 1 50); do
  docker exec "$cid" node /app/client.mjs '{"op":"alive","pid":1,"startTime":"0"}' >/dev/null 2>&1 && break
  sleep 0.2
done

node "$here/host/driver.mjs" "$cid"
rc=$?
echo "exit code of the rows: $rc"
exit "$rc"
