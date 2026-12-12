'use strict';
// Test-only network guard. Plain CommonJS so that `node --require` can preload it
// into child processes and worker threads (the typed wrapper is testing-guard.ts).
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const nodePath = require('node:path');
const workerThreads = require('node:worker_threads');

const key = Symbol.for('document-translator.network-guard');
const workerKey = Symbol.for('document-translator.network-guard.worker');
const guardPath = __filename;

function isNumeric(value) {
  return value.trim() !== '' && Number.isFinite(Number(value));
}

function isIpv4Loopback(host) {
  const parts = host.split('.');
  return parts.length === 4 && parts[0] === '127' &&
    parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function isAllowedHost(host) {
  const normalized = host.toLowerCase().replace(/\.$/, '');
  return normalized === 'localhost' || normalized === '::1' || normalized === '[::1]' ||
    isIpv4Loopback(normalized) ||
    (normalized.startsWith('::ffff:') && isIpv4Loopback(normalized.slice(7)));
}

function targetFor(args) {
  const [first, second] = args;
  if (Array.isArray(first)) return targetFor(first);
  if (typeof first === 'object' && first !== null) {
    const options = first;
    // Decide a pipe exactly as Node does: only a non-empty string path is a pipe.
    if (typeof options.path === 'string' && options.path !== '') return undefined;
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

function hasRequire(args) {
  return args.some((arg, index) => arg === '--require' && args[index + 1] === guardPath);
}

function ensureLogPath() {
  if (process.env.DT_NETWORK_GUARD_LOG) return;
  const random = Math.random().toString(36).slice(2);
  const name = `dt-network-guard-${process.pid}-${random}.log`;
  process.env.DT_NETWORK_GUARD_LOG = nodePath.join(os.tmpdir(), name);
}

function appendLog(address) {
  const file = process.env.DT_NETWORK_GUARD_LOG;
  if (!file) return false;
  try {
    fs.appendFileSync(file, `${address}\n`);
    return true;
  } catch {
    return false; // a logging failure must never unblock the guard
  }
}

function drainLog() {
  const file = process.env.DT_NETWORK_GUARD_LOG;
  if (!file) return [];
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return []; // a missing file is fine
  }
  try {
    fs.writeFileSync(file, '');
  } catch {
    // Truncation failed: lines may be reported again, which beats losing them.
  }
  return text.split('\n').filter((line) => line !== '');
}

function addNodeOptions() {
  const flag = `--require ${guardPath}`;
  const current = process.env.NODE_OPTIONS ?? '';
  if (current.includes(flag)) return;
  process.env.NODE_OPTIONS = current === '' ? flag : `${current} ${flag}`;
}

function wrapWorker() {
  const Base = workerThreads.Worker;
  if (Base[workerKey]) return;
  class GuardedWorker extends Base {
    constructor(filename, options) {
      const execArgv = [...(options?.execArgv ?? process.execArgv)];
      if (!hasRequire(execArgv)) execArgv.push('--require', guardPath);
      super(filename, { ...options, execArgv });
    }
  }
  Object.defineProperty(GuardedWorker, workerKey, { value: true });
  workerThreads.Worker = GuardedWorker;
}

function installNetworkGuard() {
  process.env.DT_NETWORK_GUARD_AUTOINSTALL = '1';
  ensureLogPath();
  addNodeOptions();
  wrapWorker();
  const original = net.Socket.prototype.connect;
  if (key in original) return;
  // Attempts written to the log file are not kept in memory too, or they would be counted twice.
  const record = { attempts: [] };
  function guarded(...args) {
    const target = targetFor(args);
    if (target === undefined || isAllowedHost(target.host)) {
      return Reflect.apply(original, this, args);
    }
    const address = `${target.host}:${target.port}`;
    if (!appendLog(address)) record.attempts.push(address);
    const error = new Error(`network guard: connection to ${address} blocked`);
    process.nextTick(() => this.destroy(error));
    return this;
  }
  Object.defineProperty(guarded, key, { value: record });
  net.Socket.prototype.connect = guarded;
}

function assertNoRemoteConnection() {
  const record = net.Socket.prototype.connect[key];
  if (record === undefined) return;
  const attempts = [...record.attempts.splice(0), ...drainLog()];
  if (attempts.length === 0) return;
  throw new Error(`network guard: remote connections attempted: ${attempts.join(', ')}`);
}

module.exports = { installNetworkGuard, assertNoRemoteConnection };
if (process.env.DT_NETWORK_GUARD_AUTOINSTALL === '1') installNetworkGuard();
