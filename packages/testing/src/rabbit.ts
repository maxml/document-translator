import { MANAGEMENT_TIMEOUT_MS } from './config';
import { isolatedName, runEndpoints, watchParent } from './factory';
import { assertTestRuntime } from './guard';

assertTestRuntime();

export interface IsolatedRabbit {
  /** amqp:// URL that already names the vhost created for this call. */
  url: string;
  /** The vhost created for this call (never "/"). */
  vhost: string;
  /** Delete the vhost (and with it its queues). Safe to call more than once. */
  close(): Promise<void>;
}

async function management(base: string, method: string, path: string, body?: unknown) {
  const url = new URL(base);
  const auth = `Basic ${Buffer.from(`${url.username}:${url.password}`).toString('base64')}`;
  url.username = '';
  url.password = '';
  const response = await fetch(new URL(path, url), {
    method,
    headers: { authorization: auth, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(MANAGEMENT_TIMEOUT_MS),
  });
  if (!response.ok && response.status !== 404) {
    throw new Error(`RabbitMQ management ${method} ${path} -> ${response.status}`);
  }
}

// RabbitMQ isolation unit: one container per run (globalSetup), one vhost per call, created
// through the management API. The name comes from the factory; no parameter.
export async function createIsolatedRabbit(): Promise<IsolatedRabbit> {
  watchParent();
  const endpoints = runEndpoints();
  const amqp = endpoints.rabbitAmqp;
  const mgmt = endpoints.rabbitManagement;
  if (!amqp || !mgmt) {
    throw new Error('the run published no RabbitMQ endpoint (globalSetup did not start one)');
  }
  const vhost = isolatedName('tk');
  const encoded = encodeURIComponent(vhost);
  const user = encodeURIComponent(new URL(amqp).username);
  await management(mgmt, 'PUT', `/api/vhosts/${encoded}`, {});
  await management(mgmt, 'PUT', `/api/permissions/${encoded}/${user}`, {
    configure: '.*',
    write: '.*',
    read: '.*',
  });
  const url = new URL(amqp);
  url.pathname = `/${encoded}`;
  let closed = false;
  return {
    url: url.toString(),
    vhost,
    async close() {
      if (closed) return;
      closed = true;
      await management(mgmt, 'DELETE', `/api/vhosts/${encoded}`);
    },
  };
}
