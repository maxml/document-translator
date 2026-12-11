import { appServiceName } from '@document-translator/logger';

/**
 * The service identity tracing and metrics are stamped with: `SERVICE_NAME` when the
 * deploy plane injects it, else this app's own literal. The logger (`./index`) asks
 * the same resolver with the same literal, so a log line and its trace name one
 * service. The telemetry package has no default name of its own, so the app supplies
 * it here, once.
 */
export const SERVICE_NAME = appServiceName('document-translator-api');
