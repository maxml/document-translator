import { SpanStatusCode } from '@opentelemetry/api';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
  type ReadableSpan,
} from '@opentelemetry/sdk-trace';
import { RedactingSpanExporter } from '../index';

// Review lane j restart v2, round 1 (rv/j-telemetry-v2-r1.md). Red tests at the CHOKE POINT of
// every span, the RedactingSpanExporter: each row builds the span the way the installed
// instrumentation (instrumentation-http 0.222, instrumentation-nestjs-core 0.68, sdk-trace 2.11)
// builds it, exports it through the wrapper and reads the exported copy back.

type Attrs = Record<string, string | number>;

async function exportOne(
  name: string,
  attrs: Attrs,
  act?: (span: ReturnType<ReturnType<TracerProvider['getTracer']>['startSpan']>) => void,
): Promise<ReadableSpan> {
  const inner = new InMemorySpanExporter();
  const provider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter: new RedactingSpanExporter(inner) })],
  });
  const span = provider.getTracer('review').startSpan(name, { attributes: attrs });
  act?.(span);
  span.end();
  await provider.forceFlush();
  const [exported] = inner.getFinishedSpans();
  await provider.shutdown();
  if (!exported) throw new Error('no span exported');
  return exported;
}

const everything = (span: ReadableSpan): string =>
  JSON.stringify({
    name: span.name,
    status: span.status,
    attributes: span.attributes,
    events: span.events,
  });

describe('RV2-1 (T5): an error message never leaves on the span STATUS', () => {
  // instrumentation-nestjs-core addError(): recordException(e) + setStatus({message: e.message}).
  // A Nest HttpException built from a StorageValidationError carries the multipart field name
  // (files.controller.ts readMultipartUpload): user input in the message.
  it('status.message of a failed handler span does not carry the error message', async () => {
    const err = new Error('unsupported multipart field: RVJ2_STATUS_FIELD');
    const span = await exportOne('FilesController.put', {}, (s) => {
      s.recordException(err);
      s.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
    });
    expect(everything(span)).not.toContain('RVJ2_STATUS_FIELD');
  });
});

describe('RV2-2 (T2): header content other than the four headers is not recorded', () => {
  // instrumentation-http 0.222 getIncomingRequestAttributes: server.address comes from the
  // Forwarded / X-Forwarded-Host / Host header, client.address from Forwarded / X-Forwarded-For.
  it.each([
    ['server.address (Host / X-Forwarded-Host header)', 'server.address'],
    ['client.address (X-Forwarded-For / Forwarded header)', 'client.address'],
    ['http.host (old semconv Host header)', 'http.host'],
    ['http.client_ip (old semconv X-Forwarded-For)', 'http.client_ip'],
  ])('%s does not carry the header text', async (_label, key) => {
    const span = await exportOne('GET', {
      [key]: 'rvj2-header-secret-host',
      'network.peer.address': '127.0.0.1',
    });
    expect(everything(span)).not.toContain('rvj2-header-secret-host');
  });
});

describe('RV2-3 (T1): an unmatched request never records its concrete path', () => {
  // http-attributes.ts plainPath(): a path whose segments are letters only is kept on an
  // unrouted span (bent to the frozen review-r1 `/up` rows). A letters-only reset / invite token
  // in the path of a 404 is then exported as url.path.
  it('url.path of a span with no http.route is not the concrete path', async () => {
    const span = await exportOne('GET', {
      'url.path': '/reset-password/RvjTwoPathSecretToken',
      'http.request.method': 'GET',
      'http.response.status_code': 404,
    });
    expect(everything(span)).not.toContain('RvjTwoPathSecretToken');
  });
});

describe('RV2-4 (T1): http.route is a template, not whatever text an instrumentation put there', () => {
  it('a route value carrying a query is not exported raw (attribute and span name)', async () => {
    const span = await exportOne('GET /cb', {
      'http.route': '/cb?next=RVJ2_ROUTE_VALUE',
      'url.path': '/cb',
    });
    expect(everything(span)).not.toContain('RVJ2_ROUTE_VALUE');
  });
});

describe('RV2-5 (T5): exception.type is a class name / code, not free text', () => {
  // sdk-trace Span.recordException: exception.type = String(error.code) when the error has a
  // code, else error.name. Neither is checked on export (allowListException keeps it as is).
  it('an error code carrying text is not exported as exception.type', async () => {
    const err = Object.assign(new Error('x'), {
      code: 'upstream rejected api key RVJ2_EXC_CODE for bob',
    });
    const span = await exportOne('handler', {}, (s) => s.recordException(err));
    expect(everything(span)).not.toContain('RVJ2_EXC_CODE');
  });

  it('an error name carrying text is not exported as exception.type', async () => {
    const err = new Error('x');
    err.name = 'login failed for user RVJ2_EXC_NAME';
    const span = await exportOne('handler', {}, (s) => s.recordException(err));
    expect(everything(span)).not.toContain('RVJ2_EXC_NAME');
  });
});

describe('RV2-6 (T5): stack frames are read from the frames, not from message lines', () => {
  it('a message line shaped like a frame is not exported in exception.stacktrace', async () => {
    const err = new Error('bad upstream reply:\n    at RVJ2_STACK_MSG:1:1');
    const span = await exportOne('handler', {}, (s) => s.recordException(err));
    expect(everything(span)).not.toContain('RVJ2_STACK_MSG');
  });
});
