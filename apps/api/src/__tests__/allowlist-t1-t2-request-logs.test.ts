/* eslint-disable @typescript-eslint/no-explicit-any */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createLogger } from '@document-translator/logger';
import { buildServer } from '../server';
import type { AppDatabase } from '../db';
import type { AuthService } from '../auth';

// Restart v2 (specs/j-v2.md), rules T1 and T2 on the PRODUCTION request-log path: buildServer
// with the app logger as Fastify's loggerInstance, real requests through Fastify, the raw lines
// the sink received.
//
// T1: request logs record the ROUTE TEMPLATE, method, status, duration and the SET of query
//     parameter NAMES; never query values, userinfo, fragments or the raw URL/target.
// T2: only `user-agent` (<= 256 chars), `content-type`, `content-length` and `x-request-id`
//     (<= 128 chars, [A-Za-z0-9._-]) are recorded; every other header is ABSENT (not masked):
//     neither its name nor its value is on any line.
//
// Replaces (supersedes) the deny-list shape test request-log-redaction.test.ts, which pinned
// `req.url` as `/healthz?token=[redacted]&ok=1`: its secret inputs (authorization, cookie,
// the 404 password) are must-not-appear cases below.

jest.mock('../error-reporter', () => ({ reportError: jest.fn() }));

const fakeDatabase = {
  connect: jest.fn(),
  disconnect: jest.fn(),
  ping: jest.fn().mockResolvedValue('ok'),
  listUsers: jest.fn().mockResolvedValue([]),
  createUser: jest.fn(),
} as unknown as AppDatabase;
const fakeAuth = { verifyToken: jest.fn().mockResolvedValue(null) } as unknown as AuthService;

type Leaf = { path: string; value: unknown };
function leaves(value: unknown, path = ''): Leaf[] {
  if (value !== null && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) =>
      leaves(v, path ? `${path}.${k}` : k),
    );
  }
  return [{ path, value }];
}

async function runRequests(
  requests: Array<{ url: string; headers?: Record<string, string>; method?: 'GET' | 'POST' }>,
): Promise<{ raw: string; lines: Array<Record<string, any>>; statuses: number[] }> {
  const raw: string[] = [];
  const logger = createLogger({ name: 'test-service', level: 'info' }, {
    write: (c: string) => void raw.push(c),
  } as never);
  const app = await buildServer({
    database: fakeDatabase,
    auth: fakeAuth,
    corsOrigin: '*',
    logLevel: 'info',
    logger,
  });
  const statuses: number[] = [];
  try {
    const fastify = app.getHttpAdapter().getInstance();
    for (const r of requests) {
      const res = await fastify.inject({
        method: r.method ?? 'GET',
        url: r.url,
        ...(r.headers ? { headers: r.headers } : {}),
      });
      statuses.push(res.statusCode);
    }
  } finally {
    await app.close();
  }
  const text = raw.join('');
  return {
    raw: text,
    lines: text
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, any>),
    statuses,
  };
}

describe('T1: request logs carry the route template, the query parameter names and no values', () => {
  let out: Awaited<ReturnType<typeof runRequests>>;
  beforeAll(async () => {
    out = await runRequests([
      {
        url: '/api/files/SEG_T1_KEY?qname_alpha=QVAL_T1_ALPHA&qname_beta=QVAL_T1_BETA&token=LEAK_T1_TOKEN',
      },
      { url: '/healthz?qname_gamma=QVAL_T1_GAMMA' },
      { url: '/no-such-route/SEG_T1_404?password=LEAK_T1_404&qname_delta=QVAL_T1_DELTA' },
      { url: '/healthz?next=%2Fcb%3Ftoken%3DLEAK_T1_ENC&x=%252Fcb%253Ftoken%253DLEAK_T1_DBL' },
      { url: '/healthz?token[]=LEAK_T1_BR1&user%5Bpassword%5D=LEAK_T1_BR2' },
    ]);
  }, 60_000);

  it('the sink is non-empty for these requests (a request line per request)', () => {
    expect(out.lines.length).toBeGreaterThanOrEqual(5);
    expect(out.statuses[1]).toBe(200);
  });

  it('writes no query value, secret or encoded secret on any line', () => {
    expect(out.raw).not.toMatch(/QVAL_T1_/);
    expect(out.raw).not.toMatch(/LEAK_T1_/);
  });

  it('writes no raw URL or target: the concrete path segment and the query string are absent', () => {
    expect(out.raw).not.toContain('SEG_T1_KEY');
    expect(out.raw).not.toContain('SEG_T1_404');
    expect(out.raw).not.toContain('qname_alpha=');
    expect(out.raw).not.toContain('?qname');
    expect(out.raw).not.toMatch(/"url":"[^"]*\?/);
  });

  it('records the route TEMPLATE of the matched route', () => {
    const values = out.lines.flatMap((l) => leaves(l)).map((x) => x.value);
    // The files route exists only while the project keeps its controller (a produced project
    // without storage logs that URL as `unmatched`): the template is expected exactly then.
    if (existsSync(join(__dirname, '../storage/files.controller.ts'))) {
      expect(values).toContain('/api/files/:key');
    }
    expect(values).toContain('/healthz');
  });

  it('records the SET of query parameter names', () => {
    const text = out.raw;
    for (const name of ['qname_alpha', 'qname_beta', 'qname_gamma']) {
      expect(text).toContain(name);
    }
  });

  it('records method, status and a numeric duration', () => {
    const all = out.lines.flatMap((l) => leaves(l));
    expect(all.some((x) => x.value === 'GET')).toBe(true);
    expect(all.some((x) => x.value === 200)).toBe(true);
    expect(
      all.some((x) => /dur|elapsed|response.?time/i.test(x.path) && typeof x.value === 'number'),
    ).toBe(true);
  });
});

describe('T2: only user-agent, content-type, content-length and x-request-id are recorded', () => {
  let out: Awaited<ReturnType<typeof runRequests>>;
  beforeAll(async () => {
    out = await runRequests([
      {
        url: '/healthz',
        headers: {
          'user-agent': 'UA_T2_visible/1.0',
          'content-type': 'application/json',
          'x-request-id': 'req-T2.id_1',
          authorization: 'Bearer LEAK_T2_AUTH',
          cookie: 'sid=LEAK_T2_COOKIE',
          'x-api-key': 'LEAK_T2_APIKEY',
          'x-custom-hdr': 'HDRVAL_T2_CUSTOM',
          'x-forwarded-for': '10.9.8.7',
          'accept-language': 'xx-T2',
          referer: 'http://r.example/?token=LEAK_T2_REFERER',
        },
      },
      {
        url: '/healthz',
        headers: { 'user-agent': 'u'.repeat(300), 'x-request-id': 'bad id <b>_LEAK_T2_RID' },
      },
      { url: '/healthz', headers: { 'x-request-id': 'r'.repeat(200) } },
    ]);
  }, 60_000);

  it('the sink is non-empty for these requests', () => {
    expect(out.lines.length).toBeGreaterThanOrEqual(3);
    expect(out.statuses).toEqual([200, 200, 200]);
  });

  it('records the allowed headers', () => {
    expect(out.raw).toContain('UA_T2_visible/1.0');
    expect(out.raw).toContain('req-T2.id_1');
    expect(out.raw).toContain('application/json');
  });

  it('drops every other header: neither value nor name is on any line (absent, not masked)', () => {
    for (const text of [
      'LEAK_T2_AUTH',
      'LEAK_T2_COOKIE',
      'LEAK_T2_APIKEY',
      'HDRVAL_T2_CUSTOM',
      '10.9.8.7',
      'LEAK_T2_REFERER',
      'x-custom-hdr',
      'x-api-key',
      'x-forwarded-for',
      'accept-language',
    ]) {
      expect(out.raw).not.toContain(text);
    }
    // absent, not masked: no header key whose value is the censor
    expect(out.raw).not.toMatch(/"authorization"\s*:/i);
    expect(out.raw).not.toMatch(/"cookie"\s*:/i);
  });

  it('bounds user-agent to 256 chars', () => {
    expect(out.raw).not.toContain('u'.repeat(257));
  });

  it('records x-request-id only within 128 chars of [A-Za-z0-9._-]', () => {
    expect(out.raw).not.toContain('LEAK_T2_RID');
    expect(out.raw).not.toContain('r'.repeat(129));
  });
});
