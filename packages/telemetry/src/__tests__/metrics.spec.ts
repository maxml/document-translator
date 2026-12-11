/* eslint-disable @typescript-eslint/no-explicit-any */
import { metrics as metricsApi } from '@opentelemetry/api';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  PeriodicExportingMetricReader,
  type DataPoint,
  type Histogram as HistogramValue,
  type MetricData,
} from '@opentelemetry/sdk-metrics';
import { BuildInfo } from '@document-translator/shared-types';
import { AppMetrics, createAppMetrics } from '../index';

// Moved from apps/api/src/metrics/__tests__/metrics.test.ts (AC5, AC6) plus the
// label allow-list (AC5b). The moved test drove buildServer; the package has no
// server, so the recording is driven through the pinned entry point:
//   AppMetrics.recordHttpRequest(labels: { method, route, status_code }, seconds)
// The wire label names stay method/route/status_code (the telemetry contract, which
// "stays" per spec section 1); the spec's `http.request.method` is the semantic
// name of the `method` label.

function setup() {
  const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
  const reader = new PeriodicExportingMetricReader({
    exporter,
    exportIntervalMillis: 2 ** 31 - 1,
  });
  const m = new AppMetrics({
    serviceName: 'test-service',
    version: '1.4.2',
    gitSha: 'ab12cd3',
    env: 'production',
    reader,
    collectHostMetrics: false,
  });
  return { exporter, m };
}

function find(exporter: InMemoryMetricExporter, name: string): MetricData {
  for (const rm of exporter.getMetrics()) {
    for (const scope of rm.scopeMetrics) {
      const hit = scope.metrics.find((x) => x.descriptor.name === name);
      if (hit) return hit;
    }
  }
  throw new Error(`metric "${name}" was not exported`);
}

const points = (m: MetricData) => m.dataPoints as DataPoint<unknown>[];

afterEach(() => metricsApi.disable());

describe('AppMetrics (moved)', () => {
  it('records http_server_* with a route TEMPLATE + status_code and exposes app_build_info', async () => {
    const { exporter, m } = setup();
    try {
      m.recordHttpRequest({ method: 'GET', route: '/api/files/:key', status_code: '200' }, 0.02);
      await m.forceFlush();

      const counter = points(find(exporter, 'http_server_requests_total')).find(
        (p) => (p.attributes as any).route === '/api/files/:key',
      );
      expect(counter?.value).toBe(1);
      expect((counter?.attributes as any).method).toBe('GET');
      expect((counter?.attributes as any).status_code).toBe('200');

      const histogram = find(exporter, 'http_server_request_duration_seconds');
      expect(histogram.descriptor.unit).toBe('s');
      const hp = points(histogram)[0];
      expect((hp?.value as HistogramValue).count).toBe(1);

      const build = points(find(exporter, 'app_build_info'))[0];
      expect(build?.value).toBe(1);
      expect(BuildInfo.parse(build?.attributes)).toEqual({
        service: 'test-service',
        version: '1.4.2',
        git_sha: 'ab12cd3',
        env: 'production',
      });
    } finally {
      await m.shutdown();
    }
  }, 30_000);

  it('is a disabled no-op when no OTLP endpoint is configured (opt-in)', () => {
    const disabled = createAppMetrics({ NODE_ENV: 'test', SERVICE_NAME: 'test-service' } as never);
    expect(disabled.enabled).toBe(false);
    expect(() =>
      disabled.recordHttpRequest({ method: 'GET', route: '/x', status_code: '200' }, 0.01),
    ).not.toThrow();
  });

  it('enables the exporter when OTEL_EXPORTER_OTLP_ENDPOINT is set and carries the caller name', async () => {
    const enabled = createAppMetrics(
      {
        NODE_ENV: 'production',
        APP_VERSION: '2.0.0',
        GIT_SHA: 'deadbeef',
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318',
        OTEL_INGEST_TOKEN: 'secret-token',
      } as unknown as NodeJS.ProcessEnv,
      { serviceName: 'test-service' } as never,
    );
    try {
      expect(enabled.enabled).toBe(true);
      expect(enabled.buildInfoLabels).toEqual({
        service: 'test-service',
        version: '2.0.0',
        git_sha: 'deadbeef',
        env: 'production',
      });
    } finally {
      await enabled.shutdown();
    }
  });
});

describe('metric label allow-list (AC5b, AC4 mutation 6)', () => {
  const IDENTITY = {
    user_id: 'USERID_LEAK',
    userId: 'USERID_LEAK2',
    tenant: 'TENANT_LEAK',
    tenant_id: 'TENANT_LEAK2',
    email: 'mail@leak.test',
    request_id: 'REQID_LEAK',
    trace_id: 'TRACEID_LEAK',
    'http.request.header.authorization': 'AUTH_LEAK',
  };

  it('identity-bearing label keys are dropped, never exported, on counter and histogram', async () => {
    const { exporter, m } = setup();
    try {
      m.recordHttpRequest(
        { method: 'POST', route: '/login', status_code: '401', ...IDENTITY } as never,
        0.05,
      );
      await m.forceFlush();
      for (const name of ['http_server_requests_total', 'http_server_request_duration_seconds']) {
        const [p] = points(find(exporter, name));
        expect(Object.keys(p?.attributes ?? {}).sort()).toEqual(['method', 'route', 'status_code']);
        expect(JSON.stringify(p?.attributes)).not.toMatch(/LEAK/);
      }
      expect(JSON.stringify(exporter.getMetrics())).not.toMatch(/LEAK/);
    } finally {
      await m.shutdown();
    }
  }, 30_000);

  it('the allowed labels still arrive (the filter drops, it does not blank everything)', async () => {
    const { exporter, m } = setup();
    try {
      m.recordHttpRequest({ method: 'GET', route: '/a/:id', status_code: '200' }, 0.01);
      await m.forceFlush();
      const [p] = points(find(exporter, 'http_server_requests_total'));
      expect(p?.attributes).toEqual({ method: 'GET', route: '/a/:id', status_code: '200' });
    } finally {
      await m.shutdown();
    }
  }, 30_000);
});
