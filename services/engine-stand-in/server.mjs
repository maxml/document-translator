// Engine stand-in: answers the HTTP contract of the translation engine at once with a marked copy of the
// input, records every engine request and serves scripted failures. No dependencies.
//
// Engine routes: GET /health, GET /languages, GET /spec, POST /translate, POST /detect.
// Control routes (all under /_stand-in, never logged, never published to the host by the compose override):
//   GET    /_stand-in/health   liveness of the stand-in itself
//   GET    /_stand-in/log      {count, requests}; optional ?path=/translate filters by path
//   DELETE /_stand-in/log      clears the log
//   POST   /_stand-in/script   {match?: {method?, path?}, times?: n, status?, retryAfterS?, hang?, delayMs?}
//   GET    /_stand-in/script   the scripted failures that are still pending
//   DELETE /_stand-in/script   clears them
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

const NAMES = {
  en: 'English',
  uk: 'Ukrainian',
  fr: 'French',
  de: 'German',
  es: 'Spanish',
  it: 'Italian',
  pt: 'Portuguese',
  pl: 'Polish',
  nl: 'Dutch',
  cs: 'Czech',
};
const CODES = Object.keys(NAMES);
export const LANGUAGES = CODES.map((code) => ({
  code,
  name: NAMES[code],
  targets: code === 'en' ? CODES.filter((other) => other !== 'en') : ['en'],
}));
export const SPEC_VERSION = '1.10.0';
const ROUTES = ['GET /languages', 'GET /health', 'GET /spec', 'POST /translate', 'POST /detect'];
const CONTROL = '/_stand-in/';
const MAX_BODY = 8 * 1024 * 1024;
const MAX_LOGGED_BODY = 4096;
// A translation takes time in proportion to its size, like the real engine's: 2 ms per 100 characters, at most
// 2 s. A client that aborts a large request therefore finds it still in flight.
const sizeDelayMs = (q) => (typeof q === 'string' ? Math.min(2000, Math.ceil(q.length / 100) * 2) : 0);

// The marker's short name of each target language, written in that language's script (non-Latin text is built
// from code points). Any other code names itself.
const NATIVE_NAME = { uk: String.fromCodePoint(0x443, 0x43a), de: 'de', en: 'en' };

const json = (status, payload) => ({ status, json: payload });
const bad = (error) => json(400, { error });

function translate(body) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return bad('Invalid request');
  const { q, format, source, target } = body;
  if (typeof q !== 'string' || q === '') return bad('Invalid text (q) parameter');
  if (format !== undefined && format !== 'text' && format !== 'html') {
    return bad(`${String(format)} format is not supported`);
  }
  const from = LANGUAGES.find((entry) => entry.code === source);
  if (source !== 'auto' && !from) return bad(`${String(source)} is not supported`);
  const to = LANGUAGES.find((entry) => entry.code === target);
  if (typeof target !== 'string' || !to) return bad(`${String(target)} is not supported`);
  if (from && !from.targets.includes(target)) return bad(`${target} is not a target of source`);
  // The same input and target always give the same output; the marker names the target language in the
  // target's own script, so the product's script check accepts the answer.
  return json(200, { translatedText: `[stand-in ${target} ${NATIVE_NAME[target] ?? target}] ${q}` });
}

function answer(route, body) {
  switch (route) {
    case 'GET /languages':
      return json(200, LANGUAGES);
    case 'GET /health':
      return json(200, { status: 'ok' });
    case 'GET /spec':
      return json(200, { info: { title: 'LibreTranslate', version: SPEC_VERSION } });
    case 'POST /translate':
      return translate(body);
    case 'POST /detect':
      if (typeof body !== 'object' || body === null || typeof body.q !== 'string' || body.q === '') {
        return bad('Invalid request');
      }
      return json(200, [{ confidence: 90, language: 'en' }]);
    default:
      return json(404, { error: 'Not found' });
  }
}

function validScript(input) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return 'The script must be an object';
  const { match = {}, times = 1, status, retryAfterS, hang, delayMs } = input;
  if (typeof match !== 'object' || match === null) return 'match must be an object';
  if (match.method !== undefined && typeof match.method !== 'string') return 'match.method must be a string';
  if (match.path !== undefined && typeof match.path !== 'string') return 'match.path must be a string';
  if (!Number.isInteger(times) || times < 1) return 'times must be a positive integer';
  if (status !== undefined && (!Number.isInteger(status) || status < 400 || status > 599)) {
    return 'status must be an integer from 400 to 599';
  }
  if (retryAfterS !== undefined && (!Number.isInteger(retryAfterS) || retryAfterS < 0)) {
    return 'retryAfterS must be a non-negative integer';
  }
  if (hang !== undefined && typeof hang !== 'boolean') return 'hang must be a boolean';
  if (delayMs !== undefined && (!Number.isInteger(delayMs) || delayMs < 0 || delayMs > 600000)) {
    return 'delayMs must be an integer from 0 to 600000';
  }
  if (status === undefined && hang !== true && delayMs === undefined) {
    return 'The script needs a status, hang: true or delayMs';
  }
  return undefined;
}

/** Starts a stand-in. Returns {server, state}; `logFile` keeps the request log across restarts. */
export function createStandIn({ logFile } = {}) {
  let log = [];
  if (logFile) {
    mkdirSync(dirname(logFile), { recursive: true });
    if (existsSync(logFile)) {
      const text = readFileSync(logFile, 'utf8');
      // A kill can cut the last append. Terminate the torn tail before the first new append, so that every
      // new record is a line of its own and parses after the next restart.
      if (text !== '' && !text.endsWith('\n')) appendFileSync(logFile, '\n');
      log = text
        .split('\n')
        .filter(Boolean)
        .flatMap((line) => {
          try {
            return [JSON.parse(line)];
          } catch {
            return []; // a line cut off by a kill is dropped, not fatal
          }
        });
    }
  }
  let scripts = [];
  const hung = new Set();

  const record = (entry) => {
    log.push(entry);
    if (logFile) appendFileSync(logFile, JSON.stringify(entry) + '\n');
  };

  const send = (res, reply, extra = {}) => {
    const payload = JSON.stringify(reply.json);
    res.writeHead(reply.status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(payload),
      Connection: 'close',
      ...extra,
    });
    res.end(payload);
  };

  const control = (method, path, query, body, res) => {
    const route = `${method} ${path}`;
    if (route === 'GET /_stand-in/health') return send(res, json(200, { status: 'ok' }));
    if (route === 'GET /_stand-in/log') {
      const only = query.get('path');
      const requests = only ? log.filter((entry) => entry.path === only) : log;
      return send(res, json(200, { count: requests.length, requests }));
    }
    if (route === 'DELETE /_stand-in/log') {
      log = [];
      if (logFile) writeFileSync(logFile, '');
      return send(res, json(200, { count: 0 }));
    }
    if (route === 'GET /_stand-in/script') return send(res, json(200, { pending: scripts }));
    if (route === 'DELETE /_stand-in/script') {
      scripts = [];
      return send(res, json(200, { pending: [] }));
    }
    if (route === 'POST /_stand-in/script') {
      const problem = validScript(body);
      if (problem) return send(res, json(400, { error: problem }));
      scripts.push({ ...body, match: body.match ?? {}, times: body.times ?? 1 });
      return send(res, json(200, { pending: scripts }));
    }
    return send(res, json(404, { error: 'Not found' }));
  };

  const server = createServer((req, res) => {
    const chunks = [];
    let size = 0;
    req.on('error', () => undefined);
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY) chunks.push(chunk);
    });
    req.on('end', () => {
      const method = (req.method ?? 'GET').toUpperCase();
      const url = new URL(req.url ?? '/', 'http://stand-in');
      const path = url.pathname;
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        body = undefined;
      }
      if (path.startsWith(CONTROL)) return control(method, path, url.searchParams, body, res);

      const raw = JSON.stringify(body) ?? '';
      record({
        at: Date.now(),
        method,
        path,
        body: raw.length <= MAX_LOGGED_BODY ? body : undefined,
        bodyBytes: size,
      });

      const index = scripts.findIndex(
        (s) => (s.match.method ?? method).toUpperCase() === method && (s.match.path ?? path) === path,
      );
      const script = index === -1 ? undefined : scripts[index];
      if (script) {
        script.times -= 1;
        if (script.times <= 0) scripts.splice(index, 1);
      }
      const finish = () => {
        if (script?.hang) {
          hung.add(res);
          res.on('close', () => hung.delete(res));
          return; // never answered
        }
        if (script?.status !== undefined) {
          const extra = script.retryAfterS === undefined ? {} : { 'Retry-After': String(script.retryAfterS) };
          return send(res, json(script.status, { error: `Scripted ${script.status}` }), extra);
        }
        const route = `${method} ${path}`;
        send(res, ROUTES.includes(route) ? answer(route, body) : json(404, { error: 'Not found' }));
      };
      const natural = method === 'POST' && path === '/translate' ? sizeDelayMs(body?.q) : 0;
      const wait = (script?.delayMs ?? 0) + natural;
      if (wait > 0) setTimeout(finish, wait);
      else finish();
    });
  });
  return { server, closeHung: () => hung.forEach((res) => res.socket?.destroy()) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.PORT ?? 5000);
  const { server } = createStandIn({ logFile: process.env.LOG_FILE });
  server.listen(port, '0.0.0.0', () => console.log(`engine stand-in listening on ${port}`));
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
}
