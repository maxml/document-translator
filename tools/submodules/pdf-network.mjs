// The PDF engine's internal network has one fixed address (the worker's bridge) and hands every other container an
// automatic one. Docker takes the first free address for an automatic one, so a container that starts before the worker
// can take the worker's address and the worker then fails with "Address already in use". The rule checked here:
// the automatic range (ip_range) lies inside the subnet and does not contain any fixed address, so no container on the
// network can be given a fixed address automatically, whatever the start order.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const NETWORK = 'pdf-internal';

function parseAddress(text) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(text).trim());
  if (match === null) return null;
  const octets = match.slice(1).map(Number);
  if (octets.some((octet) => octet > 255)) return null;
  return ((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0;
}

function parseCidr(text) {
  const parts = String(text).trim().split('/');
  if (parts.length !== 2) return null;
  const base = parseAddress(parts[0]);
  const bits = Number(parts[1]);
  if (base === null || !Number.isInteger(bits) || bits < 0 || bits > 32) return null;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return { first: (base & mask) >>> 0, last: ((base & mask) | (~mask >>> 0)) >>> 0 };
}

const inside = (range, address) => address >= range.first && address <= range.last;

/**
 * The problems of the PDF network in a rendered compose configuration (the JSON of `docker compose config`).
 * An empty list means the network is consistent. Each message names the setting to change.
 */
export function pdfNetworkProblems(rendered) {
  const problems = [];
  const network = rendered?.networks?.[NETWORK];
  const pool = network?.ipam?.config?.[0];
  if (pool === undefined || pool.subnet === undefined) return [`the ${NETWORK} network has no subnet (PDF_NETWORK_SUBNET)`];
  const subnet = parseCidr(pool.subnet);
  if (subnet === null) return [`PDF_NETWORK_SUBNET "${pool.subnet}" is not an IPv4 range such as 10.88.88.0/24`];
  let range = null;
  if (pool.ip_range === undefined) {
    problems.push(`the ${NETWORK} network has no automatic range (PDF_NETWORK_AUTO_RANGE): an automatic address could be the worker's fixed one`);
  } else {
    range = parseCidr(pool.ip_range);
    if (range === null) problems.push(`PDF_NETWORK_AUTO_RANGE "${pool.ip_range}" is not an IPv4 range such as 10.88.88.128/25`);
    else if (!inside(subnet, range.first) || !inside(subnet, range.last)) problems.push(`PDF_NETWORK_AUTO_RANGE ${pool.ip_range} is not inside PDF_NETWORK_SUBNET ${pool.subnet}`);
  }
  const seen = new Map();
  for (const [name, service] of Object.entries(rendered.services ?? {})) {
    const attachment = service.networks?.[NETWORK];
    const fixed = attachment?.ipv4_address;
    if (fixed === undefined) continue;
    const value = parseAddress(fixed);
    if (value === null) {
      problems.push(`the fixed address "${fixed}" of ${name} is not an IPv4 address`);
      continue;
    }
    if (!inside(subnet, value)) problems.push(`the fixed address ${fixed} of ${name} is not inside PDF_NETWORK_SUBNET ${pool.subnet}`);
    if (value === subnet.first) problems.push(`the fixed address ${fixed} of ${name} is the first address of the subnet, which Docker keeps for itself`);
    if (range !== null && inside(range, value)) problems.push(`the fixed address ${fixed} of ${name} is inside the automatic range ${pool.ip_range}: another container could be given it (PDF_NETWORK_WORKER_ADDRESS, PDF_NETWORK_AUTO_RANGE)`);
    if (seen.has(fixed)) problems.push(`${name} and ${seen.get(fixed)} have the same fixed address ${fixed}`);
    seen.set(fixed, name);
  }
  return problems;
}

/** Renders the compose configuration of a directory with the given environment. Throws with the compose message on failure. */
export function renderCompose(directory, env = {}) {
  const result = spawnSync('docker', ['compose', 'config', '--format', 'json'], {
    cwd: directory,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME ?? '', ...env },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0) throw new Error(`docker compose config failed: ${result.stderr}`);
  return JSON.parse(result.stdout);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const directory = process.argv[2] ?? process.cwd();
  const problems = pdfNetworkProblems(renderCompose(directory, process.env));
  if (problems.length > 0) {
    process.stderr.write(`PDF network settings contradict each other:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write('PDF network settings are consistent\n');
}
