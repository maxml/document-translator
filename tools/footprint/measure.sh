#!/usr/bin/env bash
# Measures the footprint of the project and records it under docs/evidence/footprint.
# Every docker command is limited to the compose project; nothing global is pruned.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

PROJECT=dt-footprint
export API_PORT="${API_PORT:-24100}"
export WEB_PORT="${WEB_PORT:-24101}"
export ADMIN_PORT="${ADMIN_PORT:-24102}"
export STORYBOOK_PORT="${STORYBOOK_PORT:-24103}"

if [[ "${1:-}" == "--check-readme" ]]; then
  exec node tools/footprint/readme-check.mjs
fi

compose() { docker compose -p "$PROJECT" "$@"; }

cleanup() {
  # Bring down this project only when the script exits; ignore any failure.
  compose down --volumes --remove-orphans >/dev/null 2>&1 || true
}
trap cleanup EXIT

# a. Clean this project only: containers, volumes and the images this project built; shared pulled images stay.
compose down --volumes --remove-orphans --rmi local
ids="$(docker image ls -q --filter label=com.docker.compose.project="$PROJECT" | sort -u)"
if [[ -n "$ids" ]]; then
  # shellcheck disable=SC2086
  docker image rm -f $ids >/dev/null
fi

# b. Time the first build; --no-cache makes it cold without pruning the shared cache.
START="$(date +%s)"
compose build --no-cache
first_build_seconds=$(( $(date +%s) - START ))

# c. Start the stack and sample the memory of its containers ten times, 3 s apart.
compose up --wait
container_ids="$(compose ps -q)"
peak_memory_mb=0
for ((i = 0; i < 10; i += 1)); do
  if [[ -n "$container_ids" ]]; then
    # Sum the used part of every MemUsage line and print it in MiB.
    sample="$(docker stats --no-stream --format '{{.MemUsage}}' $container_ids | node -e '
      const units = { B: 1, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3 };
      let input = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (chunk) => { input += chunk; });
      process.stdin.on("end", () => {
        let bytes = 0;
        for (const line of input.split("\n")) {
          const match = /^([\d.]+)\s*(B|KiB|MiB|GiB)$/.exec(line.split(" / ")[0].trim());
          if (match) bytes += Number(match[1]) * units[match[2]];
        }
        console.log(Math.round(bytes / 1024 ** 2));
      });
    ')"
    if [[ "$sample" =~ ^[0-9]+$ ]] && (( sample > peak_memory_mb )); then
      peak_memory_mb="$sample"
    fi
  fi
  sleep 3
done

# d. Disk: image sizes plus the volumes of this project, summed and rounded to MB.
image_bytes=0
for id in $(compose images -q | sort -u); do
  size="$(docker image inspect --format '{{.Size}}' "$id")"
  image_bytes=$(( image_bytes + size ))
done
volume_bytes="$(docker system df -v --format '{{json .}}' | PROJECT_PREFIX="${PROJECT}_" node -e '
  const units = { B: 1, kB: 1e3, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 };
  let input = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => { input += chunk; });
  process.stdin.on("end", () => {
    let data;
    try {
      data = JSON.parse(input);
    } catch {
      data = { Volumes: [] };
      for (const line of input.split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
          const parsed = JSON.parse(line);
          if (Array.isArray(parsed.Volumes)) data.Volumes.push(...parsed.Volumes);
        } catch {}
      }
    }
    const volumes = Array.isArray(data && data.Volumes) ? data.Volumes : [];
    let bytes = 0;
    for (const volume of volumes) {
      if (!String(volume.Name || "").startsWith(process.env.PROJECT_PREFIX)) continue;
      const match = /^([\d.]+)\s*(B|kB|KB|MB|GB|TB)$/.exec(String(volume.Size).trim());
      if (match) bytes += Number(match[1]) * units[match[2]];
    }
    console.log(Math.round(bytes));
  });
')"
disk_mb=$(( (image_bytes + volume_bytes + 500000) / 1000000 ))

# e. Machine: cores, memory in GB and the cpu model; no host name, no user name.
cores="$(nproc)"
mem_total_kb="$(awk '/^MemTotal:/ { print $2 }' /proc/meminfo)"
mem_gb=$(( (mem_total_kb + 524288) / 1048576 ))
cpu_model="$(awk -F ': ' '/^model name/ { print $2; exit }' /proc/cpuinfo)"
machine="$cores cores, $mem_gb GB, $cpu_model"

# f. Write the record, then print the README line to paste.
mkdir -p docs/evidence/footprint
node -e '
  const [machine, peak, disk, build] = process.argv.slice(1);
  console.log(JSON.stringify({
    measured_at: new Date().toISOString(),
    machine,
    peak_memory_mb: Number(peak),
    disk_mb: Number(disk),
    first_build_seconds: Number(build),
  }, null, 2));
' "$machine" "$peak_memory_mb" "$disk_mb" "$first_build_seconds" \
  > "docs/evidence/footprint/$(date -u +%Y%m%dT%H%M%SZ).json"

echo "Footprint: peak memory $peak_memory_mb MB, disk $disk_mb MB, first build $first_build_seconds s, measured on $machine."
