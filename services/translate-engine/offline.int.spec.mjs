import { describe, it, expect, afterAll } from '@jest/globals';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = process.cwd();
const MAX_BUFFER = 64 * 1024 * 1024;
const TIMEOUT = 1_500_000;

// The runner's HOME can be read-only and docker writes its client config there: use a directory of our own.
const DOCKER_CONFIG = mkdtempSync(join(tmpdir(), 'dt028-docker-config-'));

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
  env.DOCKER_CONFIG = DOCKER_CONFIG;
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

const created = { containers: [], networks: [] };

afterAll(() => {
  for (const id of created.containers) docker(['rm', '-f', id]);
  for (const id of created.networks) docker(['network', 'rm', id]);
  rmSync(DOCKER_CONFIG, { recursive: true, force: true });
});

// Everything offline-start.sh creates carries this text in the name of the container or network, or in the
// image tag it runs (contract.md): that is how the test attributes objects to the script on a shared host.
const SCRIPT_MARK = 'translate-engine-offline';

// Objects created between two instants, read from the daemon's event log: [{ type, id, name, image }].
function createdBetween(since, until) {
  const result = docker(['events', '--since', String(since), '--until', String(until), '--format', '{{json .}}']);
  expect(result.status).toBe(0);
  return (result.stdout ?? '')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((event) => event.Action === 'create' && (event.Type === 'container' || event.Type === 'network'))
    .map((event) => ({
      type: event.Type,
      id: event.Actor.ID,
      name: event.Actor.Attributes.name ?? '',
      image: event.Actor.Attributes.image ?? '',
    }));
}

const exists = (type, id) =>
  docker(type === 'container' ? ['container', 'inspect', id] : ['network', 'inspect', id]).status === 0;

describe('the engine starts, reports healthy and translates with no route out', () => {
  it('removes only what offline-start.sh creates', () => {
    // On a shared host other jobs start and stop containers at any time, so the whole host is never compared.
    // Two things are attributed instead: canaries this test creates (they must survive the script), and the
    // objects the script creates, found in the daemon's event log by the mark in their name or image.
    const suffix = randomBytes(4).toString('hex');
    const images = docker(['image', 'ls', '-q', '--no-trunc']);
    expect(images.status).toBe(0);
    const anyImage = (images.stdout ?? '').split(/\r?\n/).filter(Boolean)[0];
    expect(anyImage).toBeDefined();
    const canaryContainer = docker(['create', '--name', `dt028-canary-${suffix}`, anyImage]);
    expect(canaryContainer.status).toBe(0);
    created.containers.push(canaryContainer.stdout.trim());
    const canaryNetwork = docker(['network', 'create', `dt028-canary-net-${suffix}`]);
    expect(canaryNetwork.status).toBe(0);
    created.networks.push(canaryNetwork.stdout.trim());
    const canaries = [
      ['container', canaryContainer.stdout.trim()],
      ['network', canaryNetwork.stdout.trim()],
    ];

    const since = Math.floor(Date.now() / 1000) - 1;
    const result = spawnSync('bash', ['services/translate-engine/offline-start.sh'], {
      encoding: 'utf8',
      cwd: ROOT,
      env: explicitEnv(),
      maxBuffer: MAX_BUFFER,
      timeout: TIMEOUT,
    });
    expect(result.status).toBe(0);
    const until = Math.floor(Date.now() / 1000) + 1;

    const ours = createdBetween(since, until).filter(
      (object) => object.name.includes(SCRIPT_MARK) || object.image.includes(SCRIPT_MARK),
    );
    // The script must have created at least a network, the engine container and a helper container,
    // or an empty list would make the rest of the test pass without looking at anything.
    expect(ours.filter((object) => object.type === 'network').length).toBeGreaterThanOrEqual(1);
    expect(ours.filter((object) => object.type === 'container').length).toBeGreaterThanOrEqual(2);
    for (const object of ours) expect([object.type, exists(object.type, object.id)]).toEqual([object.type, false]);
    for (const [type, id] of canaries) expect([type, exists(type, id)]).toEqual([type, true]);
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
