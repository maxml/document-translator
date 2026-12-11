import { createDbClient } from '../../db/src';

const USAGE = 'usage: cleanup --before=<ISO date>';
const BEFORE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;
const OFFSET = /(?:Z|[+-]\d{2}:\d{2})$/;

function usageError(reason: string): void {
  console.error(`${USAGE}: ${reason}`);
  process.exitCode = 2;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length !== 1) {
    usageError('expected exactly one --before argument');
    return;
  }

  const arg = args[0]!;
  if (!arg.startsWith('--before=')) {
    usageError('unknown argument');
    return;
  }

  const value = arg.slice('--before='.length);
  if (value === '') {
    usageError('empty --before value');
    return;
  }
  if (!BEFORE.test(value)) {
    usageError('invalid --before value');
    return;
  }

  const normalized = value.length === 10
    ? `${value}T00:00:00Z`
    : OFFSET.test(value) ? value : `${value}Z`;
  const cutoff = new Date(normalized);
  if (Number.isNaN(cutoff.getTime())) {
    usageError('invalid --before value');
    return;
  }

  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('cleanup failed: DATABASE_URL is not set');
    process.exitCode = 1;
    return;
  }

  try {
    const db = createDbClient({ url, poolSize: 1 });
    try {
      const iso = cutoff.toISOString();
      const deleted = await db.$executeRaw`DELETE FROM translation_memo WHERE last_hit_at < ${iso}::timestamptz`;
      console.log(`deleted ${deleted}`);
    } finally {
      await db.$disconnect();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`cleanup failed: ${message}`);
    process.exitCode = 1;
  }
}

void main();
