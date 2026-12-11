import { describe, it, expect, afterAll } from '@jest/globals';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const MAX_BUFFER = 64 * 1024 * 1024;
const TIMEOUT = 1_500_000;

function explicitEnv() {
  const env = {};
  const keys = [
    'PATH',
    'HOME',
    'DOCKER_HOST',
    'DOCKER_CONFIG',
    'XDG_RUNTIME_DIR',
    'TMPDIR',
  ];
  for (const key of keys) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return env;
}

function docker(args, options = {}) {
  return spawnSync('docker', args, {
    ...options,
    encoding: 'utf8',
    cwd: ROOT,
    env: explicitEnv(),
    maxBuffer: MAX_BUFFER,
    timeout: TIMEOUT,
  });
}

function ids(kind) {
  const result =
    kind === 'containers'
      ? docker(['ps', '-aq', '--no-trunc'])
      : docker(['network', 'ls', '-q', '--no-trunc']);
  expect(result.status).toBe(0);
  return (result.stdout ?? '').split(/\r?\n/).filter(Boolean).sort();
}

const created = { containers: [], networks: [] };

afterAll(() => {
  for (const id of created.containers) docker(['rm', '-f', id]);
  for (const id of created.networks) docker(['network', 'rm', id]);
});

describe('the engine starts, reports healthy and translates with no route out', () => {
  it('removes only what offline-start.sh creates', () => {
    const before = { containers: ids('containers'), networks: ids('networks') };
    const result = spawnSync('bash', ['services/translate-engine/offline-start.sh'], {
      encoding: 'utf8',
      cwd: ROOT,
      env: explicitEnv(),
      maxBuffer: MAX_BUFFER,
      timeout: TIMEOUT,
    });
    expect(result.status).toBe(0);
    const after = { containers: ids('containers'), networks: ids('networks') };
    expect(after.containers).toEqual(before.containers);
    expect(after.networks).toEqual(before.networks);
    for (const id of before.containers) expect(after.containers).toContain(id);
  });

  it('starts and translates on an internal network without downloading models', async () => {
    const suffix = randomBytes(4).toString('hex');
    const networkName = `translate-engine-offline-${suffix}`;
    const containerName = `${networkName}-engine`;
    let networkId = '';
    let containerId = '';
    try {
      const build = docker(['build', '-t', 'translate-engine-offline-test', 'services/translate-engine']);
      expect(build.status).toBe(0);

      const network = docker(['network', 'create', '--internal', networkName]);
      networkId = (network.stdout ?? '').trim();
      if (networkId) created.networks.push(networkId);
      expect(network.status).toBe(0);
      expect(networkId).not.toBe('');

      const start = docker([
        'run',
        '-d',
        '--network',
        networkId,
        '--name',
        containerName,
        'translate-engine-offline-test',
      ]);
      containerId = (start.stdout ?? '').trim();
      if (containerId) created.containers.push(containerId);
      expect(start.status).toBe(0);
      expect(containerId).not.toBe('');

      const deadline = Date.now() + 240_000;
      let healthy = false;
      while (Date.now() < deadline) {
        const inspect = docker(['inspect', '--format', '{{.State.Health.Status}}', containerId]);
        if (inspect.status === 0 && inspect.stdout.trim() === 'healthy') {
          healthy = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      }
      if (!healthy) {
        const logs = docker(['logs', containerId]);
        const output = (logs.stdout ?? '') + (logs.stderr ?? '');
        throw new Error(`Engine did not become healthy. Logs: ${output.slice(-2000)}`);
      }

      const logs = docker(['logs', containerId]);
      expect(logs.status).toBe(0);
      const logText = `${logs.stdout ?? ''}${logs.stderr ?? ''}`.toLowerCase();
      expect(logText).not.toContain('downloading');
      expect(logText).not.toContain('updating language models');
      expect(logText).not.toContain('update models');

      const route = docker([
        'exec',
        containerId,
        'python3',
        '-c',
        "import socket; s=socket.socket(); s.settimeout(5); s.connect(('1.1.1.1', 443))",
      ]);
      expect(route.status).not.toBe(0);

      const health = docker([
        'inspect',
        '--format',
        '{{json .Config.Healthcheck.Test}}',
        containerId,
      ]);
      expect(health.status).toBe(0);
      const healthTest = JSON.parse(health.stdout.trim());
      expect(Array.isArray(healthTest)).toBe(true);
      expect(healthTest).not.toEqual(['NONE']);
      const urls = healthTest.join(' ').match(/https?:\/\/[^\s"'\\]+/gi) ?? [];
      for (const url of urls) {
        const host = new URL(url).hostname;
        expect(['localhost', '127.0.0.1', '[::1]', '::1']).toContain(host);
      }

      const script = [
        'import json, urllib.request',
        'data = json.dumps({"q": "Good morning", "source": "en", "target": "de", "format": "text"}).encode()',
        `request = urllib.request.Request('http://${containerName}:5000/translate', data=data, headers={'Content-Type': 'application/json'})`,
        'print(urllib.request.urlopen(request, timeout=60).read().decode())',
      ].join('; ');
      const translation = docker([
        'run',
        '--rm',
        '--network',
        networkId,
        '--entrypoint',
        'python3',
        'translate-engine-offline-test',
        '-c',
        script,
      ]);
      expect(translation.status).toBe(0);
      const body = JSON.parse(translation.stdout.trim());
      expect(typeof body.translatedText).toBe('string');
      expect(body.translatedText.length).toBeGreaterThan(0);
    } finally {
      if (containerId) docker(['rm', '-f', containerId]);
      if (networkId) docker(['network', 'rm', networkId]);
    }
  }, TIMEOUT);
});
