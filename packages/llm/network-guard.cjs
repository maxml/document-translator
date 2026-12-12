'use strict';
// Test-only network guard. Plain CommonJS so that `node --require` can preload it
// into child processes and worker threads (the typed wrapper is testing-guard.ts).
const net = require('node:net');
const workerThreads = require('node:worker_threads');
const childProcess = require('node:child_process');
const util = require('node:util');

const key = Symbol.for('document-translator.network-guard');
const workerKey = Symbol.for('document-translator.network-guard.worker');
const childKey = Symbol.for('document-translator.network-guard.child');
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

function withGuardOption(value) {
  const flag = `--require ${guardPath}`;
  const current = value ?? '';
  if (current.includes(flag)) return current;
  return current === '' ? flag : `${current} ${flag}`;
}

function addNodeOptions() {
  process.env.NODE_OPTIONS = withGuardOption(process.env.NODE_OPTIONS);
}

function isOptionsObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Returns the call arguments with an options object whose env carries the guard preload. The caller's env (or, when it
// gives none, the environment this process would pass on) is kept; only NODE_OPTIONS gains the guard's --require.
function guardedChildArgs(args, takesArgsArray) {
  const out = [...args];
  let index = 1;
  if (takesArgsArray) {
    if (Array.isArray(out[index])) index += 1;
    else if (out[index] == null && isOptionsObject(out[index + 1])) index += 1;
  }
  let options;
  if (isOptionsObject(out[index])) {
    options = { ...out[index] };
    out[index] = options;
  } else {
    options = {};
    out.splice(index, out[index] == null && index < out.length ? 1 : 0, options);
  }
  const env = { ...(options.env ?? process.env) };
  env.NODE_OPTIONS = withGuardOption(env.NODE_OPTIONS);
  options.env = env;
  return out;
}

// Every way of starting a child goes through one of these entry points; none of them may start an unguarded child,
// whether or not the caller passes env (the default environment is the real one, not the copy a test sandbox sees).
function wrapChildProcess() {
  const entries = [
    ['spawn', true], ['spawnSync', true], ['fork', true], ['execFile', true], ['execFileSync', true],
    ['exec', false], ['execSync', false],
  ];
  for (const [name, takesArgsArray] of entries) {
    const original = childProcess[name];
    if (typeof original !== 'function' || original[childKey]) continue;
    const wrapped = function (...args) {
      return Reflect.apply(original, this, guardedChildArgs(args, takesArgsArray));
    };
    Object.defineProperty(wrapped, 'name', { value: name });
    Object.defineProperty(wrapped, childKey, { value: true });
    const custom = original[util.promisify.custom];
    if (typeof custom === 'function') {
      Object.defineProperty(wrapped, util.promisify.custom, {
        value: function (...args) { return Reflect.apply(custom, this, guardedChildArgs(args, takesArgsArray)); },
      });
    }
    childProcess[name] = wrapped;
  }
}

function wrapWorker() {
  const Base = workerThreads.Worker;
  if (Base[workerKey]) return;
  class GuardedWorker extends Base {
    constructor(filename, options) {
      // Only the guard's --require is added to the caller's own execArgv: process-wide flags of this process
      // (e.g. --max-old-space-size) are inherited by Node and are rejected when passed explicitly.
      const execArgv = [...(options?.execArgv ?? [])];
      if (!hasRequire(execArgv)) execArgv.push('--require', guardPath);
      super(filename, { ...options, execArgv });
    }
  }
  Object.defineProperty(GuardedWorker, workerKey, { value: true });
  workerThreads.Worker = GuardedWorker;
}

function installNetworkGuard() {
  addNodeOptions();
  wrapChildProcess();
  wrapWorker();
  const original = net.Socket.prototype.connect;
  if (key in original) return;
  // Attempts of this process only; children and worker threads are blocked by their own copy of the guard.
  const record = { attempts: [] };
  function guarded(...args) {
    const target = targetFor(args);
    if (target === undefined || isAllowedHost(target.host)) {
      return Reflect.apply(original, this, args);
    }
    const address = `${target.host}:${target.port}`;
    record.attempts.push(address);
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
  const attempts = record.attempts.splice(0);
  if (attempts.length === 0) return;
  throw new Error(`network guard: remote connections attempted: ${attempts.join(', ')}`);
}

module.exports = { installNetworkGuard, assertNoRemoteConnection };
installNetworkGuard();
