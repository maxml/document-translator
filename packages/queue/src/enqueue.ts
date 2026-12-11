import type { TxLike } from '@document-translator/ledger';
import { QueueError } from './errors';
import type { Boss } from './boss';
import type { EnqueueResult, QueueItem } from './types';

export interface EnqueueDeps {
  boss: Boss;
  kinds: ReadonlySet<string>;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

// Read a required non-empty string field or throw.
function requireString(item: QueueItem, field: string): string {
  const value: unknown = item.data[field];
  if (!isNonEmptyString(value)) {
    throw new QueueError(
      'invalid_item',
      `${item.kind} item needs a non-empty string data.${field}`,
      { kind: item.kind, field },
    );
  }
  return value;
}

// Validate the payload and derive the singleton key (null: no dedup).
export function singletonKeyFor(item: QueueItem): string | null {
  const data: unknown = item.data;
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new QueueError('invalid_item', `${item.kind} item data must be an object`, {
      kind: item.kind,
    });
  }
  switch (item.kind) {
    case 'unit': {
      requireString(item, 'jobId');
      const unitId = requireString(item, 'unitId');
      const stage = requireString(item, 'stage');
      return `${unitId}:${stage}`;
    }
    case 'prepare':
    case 'finalize':
      return requireString(item, 'jobId');
    default:
      return null;
  }
}

export async function enqueueItem(
  deps: EnqueueDeps,
  tx: TxLike,
  item: QueueItem,
): Promise<EnqueueResult> {
  if (!deps.kinds.has(item.kind)) {
    throw new QueueError('unknown_kind', `no handler registered for kind ${item.kind}`, {
      kind: item.kind,
    });
  }
  const key = singletonKeyFor(item);
  if (key === null) {
    const id = await deps.boss.send(tx, item.kind, item.data, null);
    return { created: id !== null, itemId: id };
  }
  // Serialize concurrent enqueues of the same (kind, key) until commit/rollback.
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${item.kind + ':' + key}, 0))::text AS locked`;
  const rows = await tx.$queryRaw`SELECT id FROM pgboss.job WHERE name = ${item.kind} AND singleton_key = ${key} AND state IN ('created', 'retry', 'active', 'completed') LIMIT 1`;
  if (Array.isArray(rows) && rows.length > 0) {
    return { created: false, itemId: null };
  }
  const id = await deps.boss.send(tx, item.kind, item.data, key);
  return { created: id !== null, itemId: id };
}
