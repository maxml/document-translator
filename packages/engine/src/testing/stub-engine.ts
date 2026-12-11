import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import answers from '../fixtures/answers.json';

export interface LanguageEntry {
  code: string;
  name: string;
  targets: string[];
}

export interface RecordedRequest {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
  at: number;
}

export type Reply =
  | { status: number; json: unknown }
  | { status: number; body: string; contentType?: string }
  | { hang: true }
  | { destroy: true }
  | { redirect: string };
export type Handler = Reply | ((request: RecordedRequest) => Reply) | Reply[];

export interface StubEngine {
  url: string;
  requests: RecordedRequest[];
  count(path: string): number;
  on(route: string, handler: Handler): void;
  setLanguages(list: LanguageEntry[]): void;
  setVersion(version: { imageDigest?: string; modelVersion?: string }): void;
  clearRequests(): void;
  close(): Promise<void>;
}

export const DEFAULT_DIGEST = 'sha256:' + 'ab12cd34'.repeat(8);
export const DEFAULT_MODEL_VERSION = 'models-2026-12';
const codes = answers.languages.map((l) => l.code);
export const DEFAULT_LANGUAGES: LanguageEntry[] = answers.languages.map((l) => ({
  code: l.code,
  name: l.name,
  targets: l.code === 'en' ? codes.filter((c) => c !== 'en') : ['en'],
}));
const copy = (list: LanguageEntry[]): LanguageEntry[] =>
  list.map((l) => ({ ...l, targets: [...l.targets] }));
const NOT_FOUND: Reply = { status: 404, json: { error: 'Not found' } };
const bad = (error: string): Reply => ({ status: 400, json: { error } });

function jsonObject(request: RecordedRequest): Record<string, unknown> | undefined {
  const type = request.headers['content-type'];
  const { body } = request;
  const isJson = typeof type === 'string' && /^application\/json\b/i.test(type.trim());
  const isObject = typeof body === 'object' && body !== null && !Array.isArray(body);
  return isJson && isObject ? (body as Record<string, unknown>) : undefined;
}

function send(res: ServerResponse, reply: Reply): void {
  if ('hang' in reply) return;
  if ('destroy' in reply) return void res.socket?.destroy();
  if ('redirect' in reply) {
    res.writeHead(302, { Location: reply.redirect, 'Content-Length': 0, Connection: 'close' });
    res.end();
    return;
  }
  const text = 'json' in reply ? (JSON.stringify(reply.json) ?? '') : reply.body;
  const type = 'json' in reply ? 'application/json' : (reply.contentType ?? 'text/plain');
  res.writeHead(reply.status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(text),
    Connection: 'close',
  });
  res.end(text);
}

export async function startStubEngine(): Promise<StubEngine> {
  let languages = copy(DEFAULT_LANGUAGES);
  let version = { imageDigest: DEFAULT_DIGEST, modelVersion: DEFAULT_MODEL_VERSION };
  const requests: RecordedRequest[] = [];
  const sockets = new Set<Socket>();
  const defaults: Record<string, (request: RecordedRequest) => Reply> = {
    'GET /languages': () => ({ status: 200, json: languages }),
    'GET /health': () => ({ status: 200, json: { status: 'ok' } }),
    'GET /engine-version': () => ({ status: 200, json: version }),
    'POST /translate': (request) => {
      const body = jsonObject(request);
      if (!body) return bad('Invalid request');
      const { q, format, source, target } = body;
      if (typeof q !== 'string' || q === '') return bad('Invalid q');
      if ('format' in body && format !== 'text' && format !== 'html') {
        return bad('Invalid format');
      }
      const from = languages.find((l) => l.code === source);
      if (source !== 'auto' && !from) return bad('Invalid source');
      if (!languages.some((l) => l.code === target)) return bad('Invalid target');
      if (from && !from.targets.includes(String(target))) return bad('Unsupported pair');
      return { status: 200, json: { translatedText: `${String(target)}: ${q}` } };
    },
    'POST /detect': (request) => {
      const q = jsonObject(request)?.q;
      const ok = typeof q === 'string' && q !== '';
      return ok ? { status: 200, json: [{ confidence: 90, language: 'en' }] } : bad('Invalid q');
    },
  };
  const routes = new Map<string, Handler>(Object.entries(defaults));

  function resolve(handler: Handler, request: RecordedRequest): Reply {
    if (typeof handler === 'function') return handler(request);
    if (!Array.isArray(handler)) return handler;
    return (handler.length > 1 ? handler.shift() : handler[0]) as Reply;
  }

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('error', () => undefined);
    req.on('end', () => {
      let body: unknown;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        body = undefined;
      }
      const method = req.method ?? 'GET';
      const path = (req.url ?? '/').split('?')[0] ?? '/';
      const request = { method, path, headers: req.headers, body, at: Date.now() };
      requests.push(request);
      const handler = routes.get(`${method} ${path}`);
      try {
        send(res, handler ? resolve(handler, request) : NOT_FOUND);
      } catch {
        send(res, { status: 500, json: { error: 'Stub failure' } });
      }
    });
  });
  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => done());
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    count: (path) => requests.filter((r) => r.path === path).length,
    on(route, handler) {
      if (!routes.has(route)) throw new Error(`Unknown route: ${route}`);
      if (Array.isArray(handler) && handler.length === 0) throw new Error('Empty reply list');
      routes.set(route, Array.isArray(handler) ? [...handler] : handler);
    },
    setLanguages(list) {
      languages = copy(list);
    },
    setVersion(update) {
      version = { ...version, ...update };
    },
    clearRequests() {
      requests.length = 0;
    },
    close: () =>
      new Promise<void>((done) => {
        server.close(() => done());
        for (const socket of sockets) socket.destroy();
      }),
  };
}
