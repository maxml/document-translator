import { createDbClient } from '@document-translator/db';

const USAGE = 'usage: cleanup --before=<ISO date>';
const BEFORE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;

function usageError(reason: string): void {
  console.error(`${USAGE}: ${reason}`);
  process.exitCode = 2;
}

/**
 * Accepts the cut-off only if it names a real moment: the parsed calendar and clock fields must read
 * back as the same date and time (a month 13, February 30 or hour 24 is refused, not rolled over).
 * Returns the text PostgreSQL receives, with the operator's digits untouched, or null.
 */
function parseCutoff(value: string): string | null {
  const m = BEFORE.exec(value);
  if (m === null) return null;
  const [, y, mo, d, h = '00', mi = '00', s = '00', zone] = m;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = Number(h);
  const minute = Number(mi);
  const second = Number(s);
  const probe = new Date(Date.UTC(2000, 0, 1, hour, minute, second));
  probe.setUTCFullYear(year, month - 1, day);
  const readsBack = probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day
    && probe.getUTCHours() === hour && probe.getUTCMinutes() === minute && probe.getUTCSeconds() === second;
  if (!readsBack) return null;
  if (zone !== undefined && zone !== 'Z') {
    if (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4, 6)) > 59) return null;
  }
  if (value.length === 10) return `${value}T00:00:00Z`;
  return zone === undefined ? `${value}Z` : value;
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
  const cutoff = parseCutoff(value);
  if (cutoff === null) {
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
      // The cut-off goes to PostgreSQL as text, so digits finer than a millisecond are kept.
      const deleted = await db.$executeRaw`DELETE FROM translation_memo WHERE last_hit_at < ${cutoff}::text::timestamptz`;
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
