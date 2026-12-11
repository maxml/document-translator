import fs from 'node:fs';
import path from 'node:path';
import { context, metrics as metricsApi, propagation, trace } from '@opentelemetry/api';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace';
import { createLogger } from '@document-translator/logger';
import { AppMetrics, createAppMetrics, startTracing } from '../index';

// AC6: one service-name resolver, no default literal in the package, the name a
// caller passes once is read back from the span resource, the metric resource and
// the log `service`; no name and no SERVICE_NAME throws at startup.

const PKG_ROOT = path.resolve(__dirname, '../..');
// Built from parts so this very file does not contain the forbidden literal.
const PRODUCT_LITERAL = ['document-translator', 'api'].join('-');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

describe('no default service literal (AC6)', () => {
  it('the package exists and no file in it, tests included, contains the product literal', () => {
    const files = walk(PKG_ROOT);
    // Guard against a vacuous pass on an empty/missing package.
    expect(files.some((f) => f.endsWith(path.join('src', 'index.ts')))).toBe(true);
    const offenders = files.filter((f) => fs.readFileSync(f, 'utf8').includes(PRODUCT_LITERAL));
    expect(offenders).toEqual([]);
  });
});

describe('service name is required and read back from every signal', () => {
  const OLD_ENV = process.env;
  beforeEach(() => {
    process.env = { ...OLD_ENV };
    delete process.env.SERVICE_NAME;
  });
  afterEach(async () => {
    process.env = OLD_ENV;
    trace.disable();
    propagation.disable();
    context.disable();
    metricsApi.disable();
  });

  it('tracing: no name and no SERVICE_NAME throws when it would start', () => {
    expect(() =>
      startTracing(
        { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9' } as NodeJS.ProcessEnv,
        {
          exporter: new InMemorySpanExporter(),
        } as never,
      ),
    ).toThrow();
  });

  it('metrics: no name and no SERVICE_NAME throws', () => {
    expect(() => createAppMetrics({ NODE_ENV: 'test' } as NodeJS.ProcessEnv)).toThrow();
  });

  it('logger: no name and no SERVICE_NAME throws', () => {
    expect(() => createLogger({ name: undefined })).toThrow();
  });

  it('a name passed once appears as span resource service.name, metric resource service.name and log service', async () => {
    const NAME = 'custom-svc';

    // span resource
    const spanExporter = new InMemorySpanExporter();
    const handle = startTracing(
      { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9' } as NodeJS.ProcessEnv,
      { serviceName: NAME, exporter: spanExporter, flushDelayMs: 10 } as never,
    );
    expect(handle).not.toBeNull();
    trace.getTracer('id').startSpan('op').end();
    await handle?.tracerProvider.forceFlush();
    const span = spanExporter.getFinishedSpans()[0];
    expect(span?.resource.attributes['service.name']).toBe(NAME);
    await handle?.shutdown();

    // metric resource
    const metricExporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
    const reader = new PeriodicExportingMetricReader({
      exporter: metricExporter,
      exportIntervalMillis: 2 ** 31 - 1,
    });
    const m = new AppMetrics({
      serviceName: NAME,
      version: '1.0.0',
      gitSha: 'abc1234',
      env: 'test',
      reader,
      collectHostMetrics: false,
    });
    m.recordHttpRequest({ method: 'GET', route: '/x', status_code: '200' }, 0.01);
    await m.forceFlush();
    const resource = metricExporter.getMetrics()[0]?.resource;
    expect(resource?.attributes['service.name']).toBe(NAME);
    await m.shutdown();

    // log service
    const raw: string[] = [];
    createLogger({ name: NAME }, { write: (c: string) => void raw.push(c) } as never).info('x');
    expect(JSON.parse(raw.join('').trim()).service).toBe(NAME);
  }, 30_000);
});
