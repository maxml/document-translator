import { setupTranslateEnv, teardownTranslateEnv, PREFIX, submitJob, drain, outputOf, itemRows } from '../test/env';
import type { TranslateEnv } from '../test/env';
import { markFenced } from '../../ledger/src/fenced';
import { handlePrepare, handleUnit } from './index';

// FENCED_TX_ROWS=12 gives batches of 5 units, so 40 paragraphs are eight unit batches.
const PARAGRAPHS = 40;
let env: TranslateEnv;
beforeAll(async () => {
  env = await setupTranslateEnv({}, { FENCED_TX_ROWS: '12' });
});
afterAll(async () => {
  await teardownTranslateEnv(env);
});

const q = async (sql: string, params: unknown[] = []): Promise<any[]> => (await env.admin.query(sql, params)).rows;

describe('prepare in several batches with units running between them (A1)', () => {
  it('a kill after a non-final batch loses no unit item, the document is not complete, and the redelivery finishes the job', async () => {
    const md = Array.from({ length: PARAGRAPHS }, (_, i) => `Batch paragraph number ${i} here.`).join('\n\n') + '\n';
    const jobId = await submitJob(env, md);
    const held = await env.queue.fetch('prepare');

    // Kill: once at least two unit batches are committed, the handler dies before the next one.
    let committedWrites = 0;
    const dying: any = {
      ...env.deps,
      queue: {
        ...env.queue,
        fencedWrite: async (h: any, fn: any, opts: any) => {
          const result = await env.queue.fencedWrite(h, fn, opts);
          const n = (await q('SELECT count(*)::int AS n FROM units u JOIN documents d ON d.id=u.document_id WHERE d.job_id=$1', [jobId]))[0].n;
          committedWrites++;
          if (n >= 10 && n < PARAGRAPHS) throw new Error('killed between batches');
          return result;
        },
      },
    };
    await expect(handlePrepare(dying, held!)).rejects.toThrow('killed between batches');
    // The move to running, then unit batches; the blocks are written by the intake, not by prepare.
    expect(committedWrites).toBeGreaterThanOrEqual(3);

    const partial = (await q('SELECT count(*)::int AS n FROM units u JOIN documents d ON d.id=u.document_id WHERE d.job_id=$1', [jobId]))[0].n;
    expect(partial).toBeGreaterThanOrEqual(10);
    expect(partial).toBeLessThan(PARAGRAPHS);
    // Every committed unit row has its item in the same commit, and the document is not marked complete.
    expect(await itemRows(env, 'unit', jobId)).toHaveLength(partial);
    expect((await q('SELECT units_complete FROM documents WHERE job_id=$1', [jobId]))[0].units_complete).toBe(false);
    expect((await itemRows(env, 'prepare', jobId))[0].state).toBe('active');

    // Units run while prepare is still unfinished.
    const early = await drain(env, 'unit');
    expect(early).toBe(partial);
    // Prepare is unfinished, so no unit completion may have enqueued the finalize item.
    expect(await itemRows(env, 'finalize', jobId)).toHaveLength(0);

    // Redelivery of the same item continues where the last committed batch ended.
    await handlePrepare(env.deps, held!);
    expect((await q('SELECT units_complete FROM documents WHERE job_id=$1', [jobId]))[0].units_complete).toBe(true);
    expect((await itemRows(env, 'prepare', jobId))[0].state).toBe('completed');
    expect(await itemRows(env, 'unit', jobId)).toHaveLength(PARAGRAPHS);
    expect(await drain(env, 'unit')).toBe(PARAGRAPHS - partial);
    await drain(env, 'finalize');
    expect((await q('SELECT state FROM jobs WHERE id=$1', [jobId]))[0].state).toBe('succeeded');
    const done = await q('SELECT count(*)::int AS n FROM units u JOIN documents d ON d.id=u.document_id WHERE d.job_id=$1 AND u.result_text IS NOT NULL', [jobId]);
    expect(done[0].n).toBe(PARAGRAPHS);
    const output = (await outputOf(env, jobId))!;
    for (let i = 0; i < PARAGRAPHS; i++) expect(output).toContain(`${PREFIX}Batch paragraph number ${i} here.`);
    void handleUnit;
  });

  it('unit rows and their items are one transaction: a fault after the unit insert leaves neither', async () => {
    const md = Array.from({ length: 8 }, (_, i) => `Atomic paragraph number ${i} here.`).join('\n\n') + '\n';
    const jobId = await submitJob(env, md);
    const held = await env.queue.fetch('prepare');
    const unitCount = async (): Promise<number> =>
      (await q('SELECT count(*)::int AS n FROM units u JOIN documents d ON d.id=u.document_id WHERE d.job_id=$1', [jobId]))[0].n;

    // The fault is inside the transaction, right after the unit rows were inserted and before the items are enqueued.
    const faulty: any = {
      ...env.deps,
      queue: {
        ...env.queue,
        fencedWrite: (h: any, fn: any, opts: any) => env.queue.fencedWrite(h, async (tx: any) => {
          const proxy: any = new Proxy(tx, {
            get(target, prop) {
              const value = (target as any)[prop];
              if (prop === '$queryRaw') {
                return async (strings: TemplateStringsArray, ...values: unknown[]) => {
                  if (strings.join('?').includes('FROM units WHERE document_id')) throw new Error('fault after the unit insert');
                  return (target as any).$queryRaw(strings, ...values);
                };
              }
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
          markFenced(proxy);
          return fn(proxy);
        }, opts),
      },
    };
    await expect(handlePrepare(faulty, held!)).rejects.toThrow('fault after the unit insert');
    expect(await unitCount()).toBe(0);
    expect(await itemRows(env, 'unit', jobId)).toHaveLength(0);
    expect(await itemRows(env, 'finalize', jobId)).toHaveLength(0);
    expect((await q('SELECT units_complete FROM documents WHERE job_id=$1', [jobId]))[0].units_complete).toBe(false);

    // The redelivery writes every row with its item.
    await handlePrepare(env.deps, held!);
    expect(await unitCount()).toBe(8);
    expect(await itemRows(env, 'unit', jobId)).toHaveLength(8);
  });
});
