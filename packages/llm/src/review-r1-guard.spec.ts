// Review round 1 of DT-022 (hostile reviewer): routes out of the process that the network guard must close.
// Every remote address is in TEST-NET-3 (203.0.113.0/24), which is reserved for documentation and never routed.
import { spawnSync } from 'node:child_process';
import net from 'node:net';
import { Worker } from 'node:worker_threads';

const HOST = '203.0.113.9';

function guard(): any {
  return require('../testing');
}

// Waits for the first error of a socket-like emitter, or gives up after ms and destroys it.
function firstError(emitter: any, ms = 1500): Promise<string> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      try { emitter.destroy?.(); } catch { /* ignore */ }
      resolve('no error within ' + ms + ' ms');
    }, ms);
    emitter.once('error', (error: Error) => {
      clearTimeout(timer);
      try { emitter.destroy?.(); } catch { /* ignore */ }
      resolve(error.message);
    });
  });
}

// The attempt must be refused by the guard and recorded, so that the shared afterEach fails the test.
function expectBlocked(message: string): void {
  expect(message).toContain('network guard');
  expect(() => guard().assertNoRemoteConnection()).toThrow(/network guard/);
}

describe('review r1: network guard routes', () => {
  beforeAll(() => guard().installNetworkGuard());

  // http, https, tls, http2 and fetch to a remote host were probed in this round and are blocked; not repeated here.

  test('a TCP connect with an empty path option is still a remote connect and is blocked', async () => {
    // Node treats an empty path as "no path" and connects over TCP to host:port; the guard reads any string path as a unix socket.
    expectBlocked(await firstError(net.connect({ path: '', host: HOST, port: 9 } as any)));
  });

  test('a child process started by a test cannot connect to a remote host', () => {
    const code = `const s=require('net').connect(9,'${HOST}');s.on('error',e=>{console.log('ERR '+e.message);process.exit(0)});setTimeout(()=>{console.log('ERR none');process.exit(0)},1500);`;
    const result = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', timeout: 10000, env: { PATH: process.env.PATH ?? '' , NODE_OPTIONS: process.env.NODE_OPTIONS ?? '' } });
    expect(result.stdout).toContain('network guard');
  });

  test('a worker thread started by a test cannot connect to a remote host', async () => {
    const code = `const {parentPort}=require('worker_threads');const s=require('net').connect(9,'${HOST}');s.on('error',e=>{parentPort.postMessage('ERR '+e.message)});setTimeout(()=>{s.destroy();parentPort.postMessage('ERR none')},1500);`;
    const worker = new Worker(code, { eval: true });
    const message: string = await new Promise((resolve) => worker.once('message', resolve));
    await worker.terminate();
    expect(message).toContain('network guard');
  });
});
