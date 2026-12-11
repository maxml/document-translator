import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';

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
  setSpecVersion(version: string): void;
  clearRequests(): void;
  close(): Promise<void>;
}

const NAMES: Record<string, string> = {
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

export const DEFAULT_DIGEST: string = 'sha256:' + 'ab12cd34'.repeat(8);
export const DEFAULT_SPEC_VERSION: string = '1.10.0';
// A lower-case sha256 hex string standing for the checksum of services/translate-engine/models.lock.
export const DEFAULT_MODELS_CHECKSUM: string = 'c0de1e55'.repeat(8);
const copyLanguages = (list: LanguageEntry[]): LanguageEntry[] =>
  list.map((entry) => ({ ...entry, targets: [...entry.targets] }));
export const DEFAULT_LANGUAGES: LanguageEntry[] = CODES.map((code) => ({
  code,
  name: NAMES[code] as string,
  targets: code === 'en' ? CODES.filter((other) => other !== 'en') : ['en'],
}));

const ROUTES = ['GET /languages', 'GET /health', 'GET /spec', 'POST /translate', 'POST /detect'];
const NOT_FOUND: Reply = { status: 404, json: { error: 'Not found' } };
const bad = (error: string): Reply => ({ status: 400, json: { error } });

function jsonObject(request: RecordedRequest): Record<string, unknown> | undefined {
  const type = String(request.headers['content-type'] ?? '');
  const body = request.body;
  if (!/^application\/json\s*(;|$)/i.test(type)) return undefined;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
  return body as Record<string, unknown>;
}

function send(res: ServerResponse, reply: Reply): void {
  if ('hang' in reply) return;
  if ('destroy' in reply) {
    res.socket?.destroy();
    return;
  }
  let status = 302;
  let payload = '';
  let type = 'text/plain';
  const extra: Record<string, string> = {};
  if ('redirect' in reply) {
    extra['Location'] = reply.redirect;
  } else if ('json' in reply) {
    status = reply.status;
    payload = JSON.stringify(reply.json) ?? '';
    type = 'application/json; charset=utf-8';
  } else {
    status = reply.status;
    payload = reply.body;
    type = reply.contentType ?? 'text/plain';
  }
  res.writeHead(status, {
    ...extra,
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(payload),
    Connection: 'close',
  });
  res.end(payload);
}

export async function startStubEngine(): Promise<StubEngine> {
  const requests: RecordedRequest[] = [];
  const sockets = new Set<Socket>();
  const handlers = new Map<string, Handler>();
  const cursors = new Map<string, number>();
  let languages = copyLanguages(DEFAULT_LANGUAGES);
  let specVersion = DEFAULT_SPEC_VERSION;

  const translate = (body: Record<string, unknown> | undefined): Reply => {
    if (!body) return bad('Invalid request');
    const { q, format, source, target } = body;
    if (typeof q !== 'string' || q === '') return bad('Invalid text (q) parameter');
    if (format !== undefined && format !== 'text' && format !== 'html') {
      return bad(`${String(format)} format is not supported`);
    }
    const from = languages.find((entry) => entry.code === source);
    if (source !== 'auto' && !from) return bad(`${String(source)} is not supported`);
    const to = languages.find((entry) => entry.code === target);
    if (typeof target !== 'string' || !to) return bad(`${String(target)} is not supported`);
    if (from && !from.targets.includes(target)) return bad(`${target} is not a target of source`);
    return { status: 200, json: { translatedText: `${target}: ${q}` } };
  };

  const defaults = (route: string, request: RecordedRequest): Reply => {
    const body = jsonObject(request);
    switch (route) {
      case 'GET /languages':
        return { status: 200, json: languages };
      case 'GET /health':
        return { status: 200, json: { status: 'ok' } };
      case 'GET /spec':
        return { status: 200, json: { info: { title: 'LibreTranslate', version: specVersion } } };
      case 'POST /translate':
        return translate(body);
      case 'POST /detect':
        if (!body || typeof body.q !== 'string' || body.q === '') return bad('Invalid request');
        return { status: 200, json: [{ confidence: 90, language: 'en' }] };
      default:
        return NOT_FOUND;
    }
  };

  const choose = (route: string, request: RecordedRequest): Reply => {
    const handler = handlers.get(route);
    if (handler === undefined) return defaults(route, request);
    if (typeof handler === 'function') return handler(request);
    if (!Array.isArray(handler)) return handler;
    const index = cursors.get(route) ?? 0;
    cursors.set(route, index + 1);
    return handler[Math.min(index, handler.length - 1)] as Reply;
  };

  const handle = (req: IncomingMessage, res: ServerResponse): void => {
    const chunks: Buffer[] = [];
    req.on('error', () => undefined);
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      let body: unknown;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        body = undefined;
      }
      const method = (req.method ?? 'GET').toUpperCase();
      const path = (req.url ?? '/').split('?')[0] as string;
      const request: RecordedRequest = {
        method,
        path,
        headers: { ...req.headers },
        body,
        at: Date.now(),
      };
      requests.push(request);
      const route = `${method} ${path}`;
      let reply: Reply;
      try {
        reply = ROUTES.includes(route) ? choose(route, request) : NOT_FOUND;
      } catch {
        reply = { status: 500, json: { error: 'Stub handler failed' } };
      }
      send(res, reply);
    });
  };

  const server: Server = createServer(handle);
  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let closing: Promise<void> | undefined;

  return {
    url,
    requests,
    count: (path) => requests.filter((request) => request.path === path).length,
    on(route, handler) {
      if (!ROUTES.includes(route)) throw new Error(`Unknown stub route: ${route}`);
      if (Array.isArray(handler) && handler.length === 0) throw new Error('Empty reply list');
      handlers.set(route, Array.isArray(handler) ? [...handler] : handler);
      cursors.delete(route);
    },
    setLanguages(list) {
      languages = copyLanguages(list);
    },
    setSpecVersion(version) {
      specVersion = version;
    },
    clearRequests() {
      requests.length = 0;
    },
    close() {
      closing ??= new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        for (const socket of sockets) socket.destroy();
      });
      return closing;
    },
  };
}
