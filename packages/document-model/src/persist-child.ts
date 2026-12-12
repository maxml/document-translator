// Test support: a fresh process that loads one stored document by its database id and prints it as JSON.
// Started by persist.int.spec.ts; reads DATABASE_URL and DOCUMENT_ID from the environment.
import { connect } from '../../db/test/helpers/database';
import { fromRows, toJSON } from './index';
import type { BlockRow } from './index';

async function main(): Promise<void> {
  const client = await connect(process.env.DATABASE_URL as string);
  try {
    const id = process.env.DOCUMENT_ID as string;
    const doc = await client.query('SELECT meta FROM documents WHERE id = $1', [id]);
    const rows = await client.query(
      'SELECT position, block_key, kind, source_text, locator, timing, protected_spans, translations FROM blocks WHERE document_id = $1',
      [id],
    );
    const blocks: BlockRow[] = rows.rows.map((r) => ({
      position: r.position,
      blockKey: r.block_key,
      kind: r.kind,
      sourceText: r.source_text,
      locator: r.locator,
      timing: r.timing,
      protectedSpans: r.protected_spans,
      translations: r.translations,
    }));
    process.stdout.write(JSON.stringify(toJSON(fromRows({ meta: doc.rows[0].meta }, blocks))) + '\n');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  process.stderr.write(String(err && err.stack ? err.stack : err) + '\n');
  process.exit(1);
});
