// Usage: node packages/engine/src/fixtures/record.mjs
// Requires Docker and network access; the pinned image downloads its models at startup.
// Writes answers.json here, or to the path in argv[2].

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(scriptDir, '../../../..');
const adr = readFileSync(resolve(root, 'docs/adr/0016-translation-engine.md'), 'utf8');
const marker = adr.indexOf('image pinned by digest');
const digest = marker < 0 ? null : adr.slice(marker).match(/sha256:[0-9a-fA-F]{64}/)?.[0];
if (!digest) throw new Error('No pinned image digest found in the ADR.');
const image = `libretranslate/libretranslate@${digest}`;

function dockerEnv() {
  const env = {};
  for (const name of ['PATH', 'HOME', 'DOCKER_HOST', 'DOCKER_CONFIG', 'XDG_RUNTIME_DIR', 'TMPDIR']) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  return env;
}

function docker(args) {
  const result = spawnSync('docker', args, { encoding: 'utf8', env: dockerEnv() });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`docker ${args[0]} failed: ${result.stderr}`);
  return result.stdout;
}

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`GET ${url} failed with status ${response.status}.`);
  return response.json();
}

const id = docker(['run', '-d', '--rm', '-p', '127.0.0.1::5000', '-e', 'LT_LOAD_ONLY=en,uk,de', image])
  .trim();
if (!/^[0-9a-f]{12,64}$/.test(id)) throw new Error('Docker returned an invalid container id.');

try {
  const portLine = docker(['port', id, '5000/tcp']).split(/\r?\n/, 1)[0].trim();
  const port = portLine.slice(portLine.lastIndexOf(':') + 1);
  if (!/^\d+$/.test(port)) throw new Error('Docker returned an invalid published port.');
  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 300000;
  let healthy = false;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(3000) });
      if (response.status === 200 && Date.now() <= deadline) {
        healthy = true;
        break;
      }
    } catch {}
    const remaining = deadline - Date.now();
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(2000, remaining)));
  }
  if (!healthy) throw new Error('Translation engine did not become healthy within 300 seconds.');

  const languages = await getJson(`${baseUrl}/languages`);
  const spec = await getJson(`${baseUrl}/spec`);
  const texts = [
    'Noam Shazeer{v1}Google Brain noam@google.com',
    'Jakob Uszkoreit{v1}Google Research usz@google.com',
    'Google Research llion@google.com',
    'The server restarts at 03:30 and sends a report to ops@example.com.',
    'The cat sat on the mat',
  ];
  const translations = [];
  for (const source of texts) {
    for (const target of ['uk', 'de']) {
      const response = await fetch(`${baseUrl}/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: source, source: 'en', target, format: 'text' }),
      });
      if (response.status !== 200) {
        throw new Error(`Translation to ${target} failed with status ${response.status}.`);
      }
      const data = await response.json();
      translations.push({ source, from: 'en', target, answer: data.translatedText });
    }
  }

  const output = process.argv[2] ? resolve(process.argv[2]) : resolve(scriptDir, 'answers.json');
  const json = JSON.stringify({ recordedFrom: { image, specVersion: spec.info.version }, languages, translations }, null, 2);
  writeFileSync(output, `${json.replace(/[\u0080-\uFFFF]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))}\n`);
} finally {
  docker(['stop', '-t', '5', id]);
}
