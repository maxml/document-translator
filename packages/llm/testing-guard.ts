// The implementation is a plain CommonJS file so that child processes and
// worker threads can preload it with `node --require`.
const impl = require('./network-guard.cjs') as { installNetworkGuard(): void; assertNoRemoteConnection(): void };

export function installNetworkGuard(): void { impl.installNetworkGuard(); }

export function assertNoRemoteConnection(): void { impl.assertNoRemoteConnection(); }
