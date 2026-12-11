import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, '..', 'helpers', 'translator.py');

function fakeTranslator(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => handler(JSON.parse(body), res));
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function run(server, env, input) {
  return new Promise((resolve) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tr-'));
    const log = path.join(dir, 'requests.jsonl');
    const child = spawn('python3', ['-I', script], {
      env: { PATH: process.env.PATH, LT_URL: `http://127.0.0.1:${server.address().port}`, PROBE_TRANSLATOR_LOG: log, ...env },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('close', (code) => {
      const events = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
      resolve({ code, stdout, stderr, events });
    });
    child.stdin.end(input);
  });
}

test('the command sends the text to the translator, prints the answer and logs start and end', async () => {
  const seen = [];
  const server = await fakeTranslator((body, res) => {
    seen.push(body);
    res.end(JSON.stringify({ translatedText: `T:${body.q}` }));
  });
  const r = await run(server, {}, 'Hello {v1} 3.5');
  server.close();
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, 'T:Hello {v1} 3.5');
  assert.deepEqual([seen[0].q, seen[0].source, seen[0].target, seen[0].format], ['Hello {v1} 3.5', 'en', 'uk', 'text']);
  const [s, e] = r.events;
  assert.equal(s.event, 'start');
  assert.equal(e.event, 'end');
  assert.equal(s.id, e.id);
  assert.equal(s.src, 'Hello {v1} 3.5');
  assert.equal(e.out, 'T:Hello {v1} 3.5');
  assert.equal(s.stdin_bytes, Buffer.byteLength('Hello {v1} 3.5'));
  assert.ok(Array.isArray(s.argv) && s.argv.length >= 1);
  assert.ok(s.env_names.includes('LT_URL'));
  assert.deepEqual(s.env_names, [...s.env_names].sort());
  assert.ok(e.t >= s.t);
});

test('the language pair can be set by environment', async () => {
  let body;
  const server = await fakeTranslator((b, res) => { body = b; res.end(JSON.stringify({ translatedText: 'x' })); });
  await run(server, { PROBE_SOURCE: 'de', PROBE_TARGET: 'fr' }, 'Hallo');
  server.close();
  assert.deepEqual([body.source, body.target], ['de', 'fr']);
});

test('a sleep is logged as ticks, one per second, before the call', async () => {
  const server = await fakeTranslator((b, res) => res.end(JSON.stringify({ translatedText: 'x' })));
  const r = await run(server, { PROBE_SLEEP_SECONDS: '2' }, 'slow');
  server.close();
  assert.equal(r.code, 0, r.stderr);
  const ticks = r.events.filter((e) => e.event === 'tick');
  assert.ok(ticks.length >= 1 && ticks.length <= 3, String(ticks.length));
  assert.ok(r.events.at(-1).event === 'end');
  assert.ok(r.events.at(-1).t - r.events[0].t >= 1.9);
});

test('the exempt string is answered without the sleep', async () => {
  const server = await fakeTranslator((b, res) => res.end(JSON.stringify({ translatedText: 'x' })));
  const r = await run(server, { PROBE_SLEEP_SECONDS: '5', PROBE_SLEEP_SKIP: 'Hello' }, 'Hello');
  server.close();
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.events.filter((e) => e.event === 'tick').length, 0);
  assert.ok(r.events.at(-1).t - r.events[0].t < 3);
});

test('a translator error exits non-zero, prints nothing and logs the failure', async () => {
  const server = await fakeTranslator((b, res) => { res.statusCode = 500; res.end('no'); });
  const r = await run(server, {}, 'x');
  server.close();
  assert.notEqual(r.code, 0);
  assert.equal(r.stdout, '');
  assert.equal(r.events.at(-1).event, 'error');
});

test('without a log path nothing is logged', async () => {
  const server = await fakeTranslator((b, res) => res.end(JSON.stringify({ translatedText: 'ok' })));
  const r = await run(server, { PROBE_TRANSLATOR_LOG: '' }, 'x');
  server.close();
  assert.equal(r.stdout, 'ok');
  assert.deepEqual(r.events, []);
});
