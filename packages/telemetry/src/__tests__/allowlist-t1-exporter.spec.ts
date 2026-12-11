import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { RedactingSpanExporter } from '../index';

// Restart v2 (specs/j-v2.md), rules T1, T2 and T6 at the CHOKE POINT of every span: the
// RedactingSpanExporter, the only exporter ever handed to a span processor (startTracing wraps
// any exporter in it). A span built by hand with the raw HTTP attributes an instrumentation
// would set is exported through it and read back. Whatever instrumentation produced the
// attribute, the exported copy follows the allow-list.
//
// These are the secret inputs of the superseded rows of span-redaction.spec.ts (url.full,
// http.url, http.target, url.query), now must-not-appear cases.

async function exportOne(attrs: Record<string, string | number | string[]>, name = 'GET') {
  const inner = new InMemorySpanExporter();
  const provider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter: new RedactingSpanExporter(inner) })],
  });
  const span = provider.getTracer('t1').startSpan(name, { attributes: attrs });
  span.end();
  await provider.forceFlush();
  const [exported] = inner.getFinishedSpans();
  await provider.shutdown();
  return exported;
}

describe('T1: the exporter replaces the raw URL attributes', () => {
  it.each([
    [
      'url.full',
      'http://user:LEAK_T1X_UI@h.test/x/SEGX_1?qx_name=QVALX_1&token=LEAK_T1X_A#LEAK_T1X_FRAG',
    ],
    ['http.url', 'http://h.test/x/SEGX_1?password=LEAK_T1X_B&qx_name=QVALX_1'],
    ['http.target', '/x/SEGX_1?email=LEAK_T1X_C&qx_name=QVALX_1'],
    ['url.query', 'api_key=LEAK_T1X_D&qx_name=QVALX_1'],
    ['url.query', 'next=%252Fcb%253Ftoken%253DLEAK_T1X_E&qx_name=QVALX_1'],
    ['url.query', 'token[]=LEAK_T1X_F&user%5Bpassword%5D=LEAK_T1X_G&qx_name=QVALX_1'],
  ])(
    '%s (case %#): no value, userinfo, fragment or encoded secret survives',
    async (key, value) => {
      const span = await exportOne({ [key]: value });
      const text = JSON.stringify(span?.attributes);
      expect(text).not.toMatch(/LEAK_T1X_/);
      expect(text).not.toContain('QVALX_1');
      const out = span?.attributes[key];
      if (out !== undefined) expect(String(out)).not.toMatch(/[?=#@]/);
    },
  );

  // Superseded (J1): the SET of query parameter NAMES is free text (a name is whatever the caller
  // sent), and J1 has no free-text grammar. `url.query` is not in the table: absent.
  it('url.query is not exported at all (no set of names either)', async () => {
    const span = await exportOne({ 'url.query': 'qx_alpha=1&qx_beta=2&qx_alpha=3' });
    const text = JSON.stringify(span?.attributes);
    expect(text).not.toContain('qx_alpha');
    expect(text).not.toContain('qx_beta');
    expect(Object.keys(span?.attributes ?? {})).not.toContain('url.query');
  });

  it('a span name carrying a raw target is not exported with its query or concrete path', async () => {
    const span = await exportOne({}, 'GET /x/SEGX_9?token=LEAK_T1X_NAME');
    expect(span?.name).not.toContain('LEAK_T1X_NAME');
    expect(span?.name).not.toContain('?');
  });

  // Superseded (J1): `http.route === '/items/:id'` pinned the pass-through of any route text. A
  // route is exported only when it is in the registered route table, which this unit setup does
  // not register: method and status stay, the unregistered route is dropped.
  it('method and status are kept; an unregistered route is dropped', async () => {
    const span = await exportOne({
      'http.route': '/items/:id',
      'http.request.method': 'GET',
      'http.response.status_code': 200,
    });
    expect(Object.keys(span?.attributes ?? {})).not.toContain('http.route');
    expect(span?.attributes['http.request.method']).toBe('GET');
    expect(span?.attributes['http.response.status_code']).toBe(200);
  });
});

// Superseded (J1) in this block: 'keeps the four allowed headers with a valid value' pinned the
// export of user-agent text, content-type and x-request-id text. These are free text (J1 has no
// free-text grammar), so none is in the table: all four are dropped. The bounds rows below stay
// true (an absent value is within any bound).
describe('T2: only user-agent, content-type, content-length and x-request-id are recorded', () => {
  it('drops any other header attribute: the key is absent, not masked', async () => {
    const span = await exportOne({
      'http.request.header.x-custom-hdr': 'HDRX_CUSTOM_VALUE',
      'http.request.header.referer': 'http://r.example/p',
      'http.request.header.accept-language': ['xx_T2'],
      'http.response.header.x-served-by': 'HDRX_SERVED',
    });
    const attrs = span?.attributes ?? {};
    expect(Object.keys(attrs).filter((k) => /header/i.test(k))).toEqual([]);
    const text = JSON.stringify(attrs);
    expect(text).not.toContain('HDRX_');
    expect(text).not.toContain('r.example');
  });

  it('drops the user-agent and x-request-id text (free text has no grammar in J1)', async () => {
    const span = await exportOne({
      'http.request.header.user-agent': 'UAX_visible/1.0',
      'http.request.header.x-request-id': 'req-X.id_1',
    });
    const text = JSON.stringify(span?.attributes);
    for (const v of ['UAX_visible/1.0', 'req-X.id_1']) expect(text).not.toContain(v);
  });

  it('bounds user-agent to 256 chars on every carrier (header and user_agent.original)', async () => {
    const span = await exportOne({
      'http.request.header.user-agent': 'u'.repeat(500),
      'user_agent.original': 'v'.repeat(500),
    });
    const text = JSON.stringify(span?.attributes);
    expect(text).not.toContain('u'.repeat(257));
    expect(text).not.toContain('v'.repeat(257));
  });

  it('bounds x-request-id to 128 chars of [A-Za-z0-9._-]', async () => {
    const long = await exportOne({ 'http.request.header.x-request-id': 'r'.repeat(300) });
    expect(JSON.stringify(long?.attributes)).not.toContain('r'.repeat(129));
    const bad = await exportOne({
      'http.request.header.x-request-id': 'id with space<b>LEAK_T2X_RID',
    });
    expect(JSON.stringify(bad?.attributes)).not.toContain('LEAK_T2X_RID');
  });
});

describe('T6 at the span seam: strings are cut to 1024 and a 100k adversarial attribute is cheap', () => {
  it('truncates any string attribute and the span name to 1024 chars', async () => {
    const span = await exportOne({ 'app.note': 'n'.repeat(5000) }, 'q'.repeat(5000));
    expect(String(span?.attributes['app.note']).length).toBeLessThanOrEqual(1024 + 16);
    expect(String(span?.name).length).toBeLessThanOrEqual(1024 + 16);
  });

  it('exports a 100k-backslash user-agent span in under 50 ms (best of three, review r3 JR3-7)', async () => {
    const attrs = { 'user_agent.original': `"${'\\'.repeat(100_000)}` };
    await exportOne({ 'user_agent.original': 'warm' });
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 3; i++) {
      const inner = new InMemorySpanExporter();
      const exporter = new RedactingSpanExporter(inner);
      const provider = new TracerProvider({
        spanProcessors: [new SimpleSpanProcessor({ exporter: inner })],
      });
      const span = provider.getTracer('t6').startSpan('GET', { attributes: attrs });
      span.end();
      const finished = inner.getFinishedSpans();
      const t = process.hrtime.bigint();
      await new Promise<void>((resolve) => exporter.export(finished, () => resolve()));
      best = Math.min(best, Number(process.hrtime.bigint() - t) / 1e6);
      await provider.shutdown();
    }
    expect(best).toBeLessThan(50);
  });
});
