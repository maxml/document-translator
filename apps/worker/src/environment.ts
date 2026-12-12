import { resolveDatabaseUrl } from '@document-translator/config';
import type { startWorker } from './main';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * What the entrypoint does with its environment before the worker starts: the application-role URL comes from
 * DATABASE_URL when given, else from the component variables the shipped configuration provides (the same function
 * the API uses). A refused start rejects here, before the health endpoint is served.
 */
export async function startFromEnvironment(env: Env, start: typeof startWorker): ReturnType<typeof startWorker> {
  return start({ databaseUrl: resolveDatabaseUrl(env) });
}
