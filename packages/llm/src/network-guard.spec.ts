import { spawnSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../../..');

function runFixture(name: string) {
  const result = spawnSync(process.execPath, [
    path.join(ROOT, 'node_modules/jest/bin/jest.js'),
    '--config', path.join(ROOT, 'packages/llm/jest.config.guard.js'),
    '--runTestsByPath', path.join(ROOT, `packages/llm/test/fixtures/${name}.fixture.ts`),
    '--testTimeout=5000', '--no-cache',
  ], {
    cwd: ROOT, encoding: 'utf8', timeout: 90000,
    env: { ...process.env, NODE_OPTIONS: '' },
  });
  return { status: result.status, text: result.stdout + result.stderr };
}

async function blockedError(): Promise<Error> {
  const socket = net.connect({ host: '203.0.113.7', port: 9 });
  return new Promise<Error>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('timed out waiting for network guard'));
    }, 3000);
    socket.once('error', (error: Error) => {
      clearTimeout(timer);
      resolve(error);
    });
  });
}

describe('network guard', () => {
  test('a test that connects to a remote host is failed by the setup', () => {
    for (const name of ['remote-connect', 'remote-swallowed', 'remote-fetch']) {
      const result = runFixture(name);
      expect(result.status).toBe(1);
      expect(result.text).toContain('network guard');
    }
  }, 60000);

  test('a connection to the loopback address is not failed by the setup', () => {
    const result = runFixture('local-connect');
    expect(result.status).toBe(0);
    expect(result.text).toContain('1 passed');
  }, 60000);

  test('the guard blocks before any packet is sent and names the host', async () => {
    const guard: any = require('../testing');
    guard.installNetworkGuard();
    const error = await blockedError();
    expect(error.message).toContain('network guard');
    expect(error.message).toContain('203.0.113.7');
    expect(() => guard.assertNoRemoteConnection()).toThrow(/network guard/);
    expect(() => guard.assertNoRemoteConnection()).not.toThrow();
  }, 60000);

  test('the guard is installed once however many times the setup runs', async () => {
    const guard: any = require('../testing');
    guard.installNetworkGuard();
    guard.installNetworkGuard();
    await blockedError();
    expect(() => guard.assertNoRemoteConnection()).toThrow(/network guard/);
    expect(() => guard.assertNoRemoteConnection()).not.toThrow();
  }, 60000);
});
