import { EventEmitter } from 'node:events';
import { of } from 'rxjs';
import { metrics as metricsApi } from '@opentelemetry/api';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  PeriodicExportingMetricReader,
  type DataPoint,
} from '@opentelemetry/sdk-metrics';
import { AppMetrics } from '../index';
import { MetricsHttpInterceptor } from '../nest';

// The Nest interceptor lives at the `@document-translator/telemetry/nest` sub-path
// (coordinator). Driven with a structural ExecutionContext; the response `finish`
// event records the metrics. A request carrying identity (user, tenant, request id)
// must not turn any of it into a label.

afterEach(() => metricsApi.disable());

describe('MetricsHttpInterceptor (/nest sub-path)', () => {
  it('records the route TEMPLATE and wire status with no identity label, and does not break the handler', async () => {
    const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
    const reader = new PeriodicExportingMetricReader({
      exporter,
      exportIntervalMillis: 2 ** 31 - 1,
    });
    const metrics = new AppMetrics({
      serviceName: 'test-service',
      version: '1.0.0',
      gitSha: 'abc1234',
      env: 'test',
      reader,
      collectHostMetrics: false,
    });
    const raw = Object.assign(new EventEmitter(), { statusCode: 200 });
    const request = {
      method: 'GET',
      routeOptions: { url: '/api/files/:key' },
      url: '/api/files/file_abc123?token=LEAK_NEST',
      headers: { 'x-request-id': 'REQID_LEAK', authorization: 'Bearer AUTH_LEAK' },
      user: { id: 'USERID_LEAK', tenantId: 'TENANT_LEAK', email: 'mail@leak.test' },
    };
    const context = {
      getType: () => 'http',
      switchToHttp: () => ({ getRequest: () => request, getResponse: () => ({ raw }) }),
    };
    const interceptor = new MetricsHttpInterceptor(metrics);
    try {
      const result: unknown[] = [];
      await new Promise<void>((resolve, reject) => {
        interceptor.intercept(context as never, { handle: () => of('body') }).subscribe({
          next: (v) => result.push(v),
          error: reject,
          complete: () => resolve(),
        });
      });
      expect(result).toEqual(['body']);
      raw.emit('finish');
      await new Promise((r) => setImmediate(r));
      await metrics.forceFlush();

      const all = exporter.getMetrics().flatMap((rm) => rm.scopeMetrics.flatMap((s) => s.metrics));
      const counter = all.find((m) => m.descriptor.name === 'http_server_requests_total');
      const [point] = (counter?.dataPoints ?? []) as DataPoint<unknown>[];
      expect(point?.attributes).toEqual({
        method: 'GET',
        route: '/api/files/:key',
        status_code: '200',
      });
      expect(JSON.stringify(exporter.getMetrics())).not.toMatch(/LEAK|file_abc123/);
    } finally {
      await metrics.shutdown();
    }
  }, 30_000);

  it('is a pure passthrough when metrics are disabled', async () => {
    const metrics = new AppMetrics({
      serviceName: 'test-service',
      version: '1.0.0',
      gitSha: 'abc1234',
      env: 'test',
    });
    expect(metrics.enabled).toBe(false);
    const interceptor = new MetricsHttpInterceptor(metrics);
    const out: unknown[] = [];
    interceptor
      .intercept({ getType: () => 'http' } as never, { handle: () => of(1) })
      .subscribe((v) => out.push(v));
    expect(out).toEqual([1]);
  });
});
