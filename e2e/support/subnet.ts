// The PDF engine's internal network has a fixed address range (compose/pdf-engine.yml), so two stacks on one host cannot
// both use the default. An e2e stack picks a range no Docker network of the host holds and passes it to compose as
// PDF_NETWORK_SUBNET, PDF_NETWORK_WORKER_ADDRESS and PDF_NETWORK_AUTO_RANGE (the three belong together).
import { execFileSync } from 'node:child_process';

interface Cidr {
  base: number;
  bits: number;
}

function parseCidr(text: string): Cidr | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(text.trim());
  if (match === null) return null;
  const octets = match.slice(1, 5).map(Number);
  const bits = Number(match[5]);
  if (octets.some((o) => o > 255) || bits > 32) return null;
  return { base: ((octets[0]! << 24) | (octets[1]! << 16) | (octets[2]! << 8) | octets[3]!) >>> 0, bits };
}

/** True when the two IPv4 ranges share an address. A range that is not IPv4 CIDR text overlaps nothing here. */
export function overlaps(a: string, b: string): boolean {
  const x = parseCidr(a);
  const y = parseCidr(b);
  if (x === null || y === null) return false;
  const bits = Math.min(x.bits, y.bits);
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return ((x.base & mask) >>> 0) === ((y.base & mask) >>> 0);
}

const DEFAULT_SUBNET = '10.88.88.0/24';

export interface PdfNetwork {
  PDF_NETWORK_SUBNET: string;
  PDF_NETWORK_WORKER_ADDRESS: string;
  /** Where Docker takes addresses for containers without a fixed one: the upper half, so it never holds the worker. */
  PDF_NETWORK_AUTO_RANGE: string;
}

/** A /24 inside 10.64.0.0/10 that overlaps none of `taken`, and the worker address in it (the .2, as in the default). */
export function pickPdfNetwork(taken: readonly string[], random: () => number = Math.random): PdfNetwork {
  for (let attempt = 0; attempt < 2000; attempt += 1) {
    const second = 64 + Math.floor(random() * 64);
    const third = Math.floor(random() * 256);
    const subnet = `10.${second}.${third}.0/24`;
    // The default range of the compose files stays out: a stack started by hand on the same host may hold it.
    if ([...taken, DEFAULT_SUBNET].some((t) => overlaps(t, subnet))) continue;
    return {
      PDF_NETWORK_SUBNET: subnet,
      PDF_NETWORK_WORKER_ADDRESS: `10.${second}.${third}.2`,
      PDF_NETWORK_AUTO_RANGE: `10.${second}.${third}.128/25`,
    };
  }
  throw new Error('No free address range for the PDF engine network was found among the Docker networks of this host.');
}

/** The IPv4 ranges of every Docker network on this host. Reads only; creates nothing. */
export function dockerSubnets(): string[] {
  const ids = execFileSync('docker', ['network', 'ls', '-q'], { encoding: 'utf8' }).split('\n').filter((id) => id !== '');
  if (ids.length === 0) return [];
  const out = execFileSync('docker', ['network', 'inspect', '--format', '{{range .IPAM.Config}}{{.Subnet}}\n{{end}}', ...ids], { encoding: 'utf8' });
  return out.split('\n').map((line) => line.trim()).filter((line) => line !== '');
}

/** Chosen once per test process: every compose call of one stack must see the same range. */
let chosen: PdfNetwork | undefined;
export function pdfNetworkEnv(): PdfNetwork {
  chosen ??= pickPdfNetwork(dockerSubnets());
  return chosen;
}
