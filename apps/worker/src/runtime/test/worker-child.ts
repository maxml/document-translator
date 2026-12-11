import { startWorker } from '../../main';
import { createDbClient } from '../../../../../packages/db/src';
import type { HandlerEntry } from '../../../../../packages/queue/src';
import { buildHandlers } from './handlers';

// Emit one structured event line on stdout.
function emit(ev: string, fields: Record<string, unknown> = {}): void {
  process.stdout.write('EV ' + JSON.stringify({ ev, at: Date.now(), ...fields }) + '\n');
}

const databaseUrl = process.env.DATABASE_URL;
const gateDir = process.env.GATE_DIR;
if (!databaseUrl || !gateDir) {
  process.stderr.write('DATABASE_URL and GATE_DIR are required\n');
  process.exit(2);
}

let worker: { queue: any; stop(): Promise<void> } | undefined;
// Second client for the handlers' own reads.
const db = createDbClient({ url: databaseUrl, poolSize: 5 });

const handlers: HandlerEntry[] = buildHandlers({ emit, gateDir, getQueue: () => worker!.queue, db });
const kind = process.env.EXTRA_KIND;
if (kind) {
  // Kind registered for the deadline check test.
  handlers.push({
    id: kind,
    path: 'apps/worker/src/' + kind + '/handler.ts',
    module: { kind, deadline: 30, handle: async () => undefined },
  });
}

const main = async (): Promise<void> => {
  try {
    worker = await startWorker({ databaseUrl, handlers, hooks: [] });
  } catch (error) {
    const message = String(error && (error as Error).message ? (error as Error).message : error);
    process.stderr.write(message + '\n');
    emit('START_FAILED', { message });
    process.exit(1);
  }
  emit('READY');
};

void main();
