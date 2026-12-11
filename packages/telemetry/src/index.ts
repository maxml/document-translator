// @document-translator/telemetry — tracing, metrics and the OTLP helpers for any
// process (API, worker, a future service). The service name is a required
// parameter; redaction is enforced on the final form of both signals. See README.md.
export { startTracing } from './tracing';
export type { StartTracingOptions, TracingProviderHandle } from './tracing';
export { RedactingSpanExporter } from './redacting-exporter';
export { EXPORT_ATTRIBUTES, SERVICE_NAME_GRAMMAR } from './export-attributes';
export type { AttributeGrammar } from './export-attributes';
export { registerRouteTemplates, watchFastifyRoutes } from './routes';
export { defineEventNames, defineSpanNames } from './names';
export { injectTraceContext, extractTraceContext } from './propagation';
export { AppMetrics, createAppMetrics } from './metrics';
export type { AppMetricsOptions, CreateAppMetricsOptions, HttpRequestLabels } from './metrics';
export { buildInfoFromEnv, otlpExporterHeaders, otlpSignalUrl } from './otlp';
