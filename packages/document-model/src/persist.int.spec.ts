import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import * as path from 'node:path';
import type { Client } from 'pg';
import { connect, migratedDatabase } from '../../db/test/helpers/database';
import type { TestDb } from '../../db/test/helpers/database';
import { insertDocument, insertJob } from '../../db/test/helpers/rows';
import { fromJSON, toJSON, toRows } from './index';
import { attachTranslation } from './unchecked';
import type { Document } from './index';
import { generateDocument, readMarkdown } from './test-support';

const MD = '# Title\n\nSome `code` and [a link](http://x.test).\n\n- one\n- two\n\n```js\nlet a = 1;\n```\n';

describe('stored document', () => {
  let db: TestDb;
  let admin: Client;
  let app: Client;

  beforeAll(async () => {
    db = await migratedDatabase();
    admin = await connect(db.migratorUrl);
    app = await connect(db.appUrl);
  });
  afterAll(async () => {
    await app?.end();
    await admin?.end();
    await db?.drop();
  });

  async function store(doc: Document): Promise<string> {
    const jobId = await insertJob(admin);
    const documentId = await insertDocument(admin, jobId);
    const rows = toRows(doc);
    await app.query('UPDATE documents SET meta = $2::jsonb WHERE id = $1', [documentId, JSON.stringify(rows.document.meta)]);
    // inserted in reverse order: the position, not the insert order, decides
    for (const b of [...rows.blocks].reverse()) {
      await app.query(
        `INSERT INTO blocks (document_id, position, block_key, kind, source_text, locator, timing, protected_spans, translations)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb)`,
        [
          documentId, b.position, b.blockKey, b.kind, b.sourceText, JSON.stringify(b.locator),
          b.timing === null ? null : JSON.stringify(b.timing), JSON.stringify(b.protectedSpans), JSON.stringify(b.translations),
        ],
      );
    }
    return documentId;
  }

  function loadInNewProcess(documentId: string): Document {
    const child = spawnSync(process.execPath, ['-r', '@swc-node/register', path.resolve(__dirname, 'persist-child.ts')], {
      cwd: path.resolve(__dirname, '../../..'),
      env: { ...process.env, NODE_OPTIONS: '', DATABASE_URL: db.appUrl, DOCUMENT_ID: documentId },
      encoding: 'utf8',
      timeout: 60_000,
    });
    if (child.status !== 0) throw new Error(`child failed: ${child.stderr}`);
    return fromJSON(JSON.parse(child.stdout));
  }

  it('a stored document reloads with the same blocks in the same order', async () => {
    let doc = readMarkdown(MD);
    for (const b of doc.blocks) if (b.translatable) doc = attachTranslation(doc, b.id, 'uk', `UK ${b.text}`);
    let timed = generateDocument(7, { timed: true, translated: true });
    for (let seed = 8; !timed.blocks.some((b) => b.timing) || !timed.blocks.some((b) => Object.keys(b.translations).length); seed++) {
      timed = generateDocument(seed, { timed: true, translated: true });
    }
    expect(timed.blocks.some((b) => b.timing)).toBe(true);
    expect(timed.blocks.some((b) => Object.keys(b.translations).length > 0)).toBe(true);
    expect(doc.blocks.map((b) => b.kind)).toEqual(['heading', 'paragraph', 'list_item', 'list_item', 'code']);
    for (const original of [doc, timed, generateDocument(3), generateDocument(11, { timed: true })]) {
      const loaded = loadInNewProcess(await store(original));
      expect(loaded.blocks.map((b) => b.id)).toEqual(original.blocks.map((b) => b.id));
      expect(loaded.blocks.map((b) => b.kind)).toEqual(original.blocks.map((b) => b.kind));
      expect(loaded.blocks.map((b) => b.timing)).toEqual(original.blocks.map((b) => b.timing));
      expect(loaded.blocks.map((b) => b.translations)).toEqual(original.blocks.map((b) => b.translations));
      expect(toJSON(loaded)).toEqual(toJSON(original));
    }
  });

  it('the database refuses what the model refuses', async () => {
    const jobId = await insertJob(admin);
    const documentId = await insertDocument(admin, jobId);
    const insert = (pos: number, key: string, kind: string, translations = '{}'): Promise<unknown> =>
      app.query(
        'INSERT INTO blocks (document_id, position, block_key, kind, source_text, translations) VALUES ($1, $2, $3, $4, $5, $6::jsonb)',
        [documentId, pos, key, kind, 'x', translations],
      );
    await insert(0, 'k', 'paragraph');
    await expect(insert(1, 'k', 'paragraph')).rejects.toThrow(/block_key/);
    await expect(insert(2, 'z', 'footnote')).rejects.toThrow(/blocks_kind_check/);
    await expect(insert(3, 'y', 'code', '{"uk":"x"}')).rejects.toThrow(/blocks_code_untranslated_check/);
  });
});
