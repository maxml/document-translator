import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export interface RealEngine {
  url: string;
  containerId: string;
  imageTag: string;
  stop(): Promise<void>;
}

const REPO_ROOT = resolve(__dirname, '../../../..');
const ENV_KEYS = ['PATH', 'HOME', 'DOCKER_HOST', 'DOCKER_CONFIG', 'XDG_RUNTIME_DIR', 'TMPDIR'];
const started = new Set<string>();
// The runner's HOME can be read-only and docker writes its client config there: use a directory of our own.
const DOCKER_CONFIG = mkdtempSync(join(tmpdir(), 'dt028-docker-config-'));

const tail = (text: string): string => text.slice(-2000);
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Returns the single pinned base image digest named in the compose file. */
export function pinnedBaseDigest(): string {
  const text = readFileSync(resolve(REPO_ROOT, 'compose/translate-engine.yml'), 'utf8');
  const pattern = /libretranslate\/libretranslate@(sha256:[0-9a-f]{64})(?![0-9a-f])/g;
  const digests = [...new Set([...text.matchAll(pattern)].map((m) => m[1] as string))];
  if (digests.length === 0) throw new Error('No pinned libretranslate digest in compose file');
  if (digests.length > 1) throw new Error(`Conflicting pinned digests: ${digests.join(', ')}`);
  return digests[0] as string;
}

/** Explicit environment for docker child processes; nothing else is inherited. */
export function dockerEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  env.DOCKER_CONFIG = DOCKER_CONFIG;
  return env;
}

function docker(args: string[], timeout: number): SpawnSyncReturns<string> {
  return spawnSync('docker', args, {
    env: dockerEnv(),
    stdio: 'pipe',
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout,
  });
}

function dockerOut(args: string[], timeout = 60_000): string {
  const res = docker(args, timeout);
  if (res.status !== 0) {
    const cause = res.error ? ` (${res.error.message})` : '';
    throw new Error(
      `docker ${args[0]} failed with status ${String(res.status)}${cause}: ${tail(res.stderr || '')}`,
    );
  }
  return res.stdout;
}

function stopContainer(id: string): void {
  if (!started.delete(id)) return;
  // Only the recorded id is ever targeted; a container that is already gone is not an error.
  docker(['stop', '-t', '5', id], 60_000);
}

process.on('exit', () => {
  for (const id of [...started]) stopContainer(id);
});

async function waitForHealth(url: string): Promise<boolean> {
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) });
      if (res.status === 200) return true;
    } catch {
      // Not ready yet; retry below.
    }
    await sleep(500);
  }
  return false;
}

export async function startRealEngine(): Promise<RealEngine> {
  const imageTag = `translate-engine-test:${randomBytes(4).toString('hex')}`;
  const context = resolve(REPO_ROOT, 'services/translate-engine');
  dockerOut(['build', '-t', imageTag, context], 1_500_000);

  const containerId = dockerOut(['run', '-d', '--rm', '-p', '127.0.0.1::5000', imageTag]).trim();
  if (!/^[0-9a-f]{12,64}$/.test(containerId)) {
    throw new Error(`Unexpected container id from docker run: ${containerId.slice(0, 200)}`);
  }
  started.add(containerId);

  try {
    const firstLine = dockerOut(['port', containerId, '5000/tcp']).split('\n')[0] ?? '';
    const port = firstLine.trim().split(':').pop() ?? '';
    if (!/^\d+$/.test(port)) throw new Error(`Cannot parse published port from: ${firstLine}`);
    const url = `http://127.0.0.1:${port}`;

    if (!(await waitForHealth(url))) {
      // Read the logs before stopping: --rm removes the container once it stops.
      const logs = docker(['logs', containerId], 60_000);
      stopContainer(containerId);
      throw new Error(
        `Engine did not become healthy at ${url}: ${tail(`${logs.stdout}${logs.stderr}`)}`,
      );
    }

    return {
      url,
      containerId,
      imageTag,
      stop: async (): Promise<void> => {
        stopContainer(containerId);
      },
    };
  } catch (err) {
    stopContainer(containerId);
    throw err;
  }
}
