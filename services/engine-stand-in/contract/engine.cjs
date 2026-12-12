// Stands in for packages/engine/src/testing/real-engine.ts inside the contract run (contract/jest.config.cjs
// maps the import). The adapter contract test then builds and starts the stand-in container where it would
// have started the real engine, so the two cannot drift apart.
const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { resolve } = require('node:path');
const real = require('../../../packages/engine/src/testing/real-engine');

const CONTEXT = resolve(__dirname, '..');
const started = new Set();

function docker(args, timeout) {
  const res = spawnSync('docker', args, {
    env: real.dockerEnv(),
    stdio: 'pipe',
    encoding: 'utf8',
    timeout,
  });
  if (res.status !== 0) {
    throw new Error(`docker ${args[0]} failed (${String(res.status)}): ${(res.stderr || '').slice(-2000)}`);
  }
  return res.stdout.trim();
}

function stop(id, imageTag) {
  if (started.delete(id)) spawnSync('docker', ['stop', '-t', '2', id], { env: real.dockerEnv(), timeout: 60000 });
  if (imageTag) spawnSync('docker', ['rmi', imageTag], { env: real.dockerEnv(), timeout: 60000 });
}

async function startRealEngine() {
  const imageTag = `engine-stand-in-contract:${randomBytes(4).toString('hex')}`;
  docker(['build', '-t', imageTag, CONTEXT], 600000);
  let containerId;
  try {
    containerId = docker(['run', '-d', '--rm', '-p', '127.0.0.1::5000', imageTag], 60000);
    started.add(containerId);
    const port = docker(['port', containerId, '5000/tcp'], 60000).split('\n')[0].split(':').pop();
    const url = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 60000;
    for (;;) {
      try {
        const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) });
        if (res.status === 200) break;
      } catch {
        // not ready yet
      }
      if (Date.now() > deadline) throw new Error('The stand-in did not become healthy');
      await new Promise((done) => setTimeout(done, 200));
    }
    return { url, containerId, imageTag, stop: async () => stop(containerId, imageTag) };
  } catch (error) {
    if (containerId) stop(containerId, imageTag);
    else spawnSync('docker', ['rmi', imageTag], { env: real.dockerEnv(), timeout: 60000 });
    throw error;
  }
}

process.on('exit', () => {
  for (const id of [...started]) stop(id);
});

module.exports = { startRealEngine, pinnedBaseDigest: real.pinnedBaseDigest, dockerEnv: real.dockerEnv };
