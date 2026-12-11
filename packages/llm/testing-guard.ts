import * as net from 'node:net';

const key = Symbol.for('document-translator.network-guard');
interface Shared { attempts: string[] }
interface Target { host: string; port: string }

function isNumeric(value: string): boolean {
  return value.trim() !== '' && Number.isFinite(Number(value));
}

function isIpv4Loopback(host: string): boolean {
  const parts = host.split('.');
  return parts.length === 4 && parts[0] === '127' &&
    parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function isAllowedHost(host: string): boolean {
  const normalized = host.toLowerCase().replace(/\.$/, '');
  return normalized === 'localhost' || normalized === '::1' || normalized === '[::1]' ||
    isIpv4Loopback(normalized) ||
    (normalized.startsWith('::ffff:') && isIpv4Loopback(normalized.slice(7)));
}

function targetFor(args: readonly unknown[]): Target | undefined {
  const [first, second] = args;
  if (Array.isArray(first)) return targetFor(first);
  if (typeof first === 'object' && first !== null) {
    const options = first as { path?: unknown; host?: unknown; port?: unknown };
    if (typeof options.path === 'string') return undefined;
    if (options.host == null && options.port == null) return undefined;
    return {
      host: options.host == null || options.host === '' ? 'localhost' : String(options.host),
      port: String(options.port ?? ''),
    };
  }
  if (typeof first === 'string' && !isNumeric(first)) return undefined;
  if (typeof first !== 'string' && typeof first !== 'number') return undefined;
  return {
    host: typeof second === 'string' && second !== '' ? second : 'localhost',
    port: String(first),
  };
}

export function installNetworkGuard(): void {
  const original = net.Socket.prototype.connect;
  if (key in original) return;
  const record: Shared = { attempts: [] };
  function guarded(this: net.Socket, ...args: unknown[]): net.Socket {
    const target = targetFor(args);
    if (target === undefined || isAllowedHost(target.host)) {
      return Reflect.apply(original, this, args) as net.Socket;
    }
    const address = `${target.host}:${target.port}`;
    record.attempts.push(address);
    const error = new Error(`network guard: connection to ${address} blocked`);
    process.nextTick(() => this.destroy(error));
    return this;
  }
  Object.defineProperty(guarded, key, { value: record });
  net.Socket.prototype.connect = guarded as net.Socket['connect'];
}

export function assertNoRemoteConnection(): void {
  const current = net.Socket.prototype.connect as unknown as Record<symbol, Shared | undefined>;
  const record = current[key];
  if (record === undefined || record.attempts.length === 0) return;
  const attempts = record.attempts.splice(0);
  throw new Error(`network guard: remote connections attempted: ${attempts.join(', ')}`);
}
