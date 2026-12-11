import type { Client } from 'pg';
import { connect, migratedDatabase } from '../test/helpers/database';
import { eventRows, insertJobAt } from '../test/helpers/rows';

const APPEND = "SELECT append_job_event($1, 'progress', $2) AS seq";
const range = (n: number, from: number): number[] => Array.from({ length: n }, (_, i) => i + from);
const asc = (a: number, b: number): number => a - b;

describe('job_events sequence numbers', () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let mig: Client;

  beforeAll(async () => {
    db = await migratedDatabase();
    mig = await connect(db.migratorUrl);
  });

  afterAll(async () => {
    await mig.end();
    await db.drop();
  });

  async function appendOne(c: Client, jobId: string, payload: object = {}): Promise<number> {
    const res = await c.query(APPEND, [jobId, JSON.stringify(payload)]);
    return Number(res.rows[0].seq);
  }

  async function appendConcurrently(jobId: string, n: number, hold: boolean): Promise<number[]> {
    const clients: Client[] = [];
    try {
      for (let i = 0; i < n; i++) clients.push(await connect(db.appUrl));
      const settled = await Promise.allSettled(
        clients.map(async (c, i) => {
          if (!hold) return appendOne(c, jobId, { writer: i });
          await c.query('BEGIN');
          try {
            const seq = await appendOne(c, jobId, { writer: i });
            await c.query('SELECT pg_sleep(0.05)');
            await c.query('COMMIT');
            return seq;
          } catch (error) {
            await c.query('ROLLBACK').catch(() => undefined);
            throw error;
          }
        }),
      );
      return settled.map((s) => {
        if (s.status === 'rejected') throw s.reason;
        return s.value;
      });
    } finally {
      await Promise.all(clients.map((c) => c.end()));
    }
  }

  it('twenty concurrent appends give a gapless sequence', async () => {
    for (let round = 0; round < 6; round++) {
      const jobId = await insertJobAt(mig, 'received');
      const returned = await appendConcurrently(jobId, 20, round % 2 === 1);
      expect([...returned].sort(asc)).toEqual(range(20, 1));
      const rows = await eventRows(mig, jobId);
      expect(rows.map((r) => Number(r.seq))).toEqual(range(20, 1));
      expect(rows.map((r) => Number(r.payload.writer)).sort(asc)).toEqual(range(20, 0));
    }
  });

  it('(job_id, seq) is unique', async () => {
    const a = await insertJobAt(mig, 'received');
    const b = await insertJobAt(mig, 'received');
    const insert = "INSERT INTO job_events (job_id, seq, kind, payload) VALUES ($1, 1, 'x', '{}')";
    await mig.query(insert, [a]);
    await expect(mig.query(insert, [a])).rejects.toMatchObject({ code: '23505' });
    await mig.query(insert, [b]);
    expect(await eventRows(mig, a)).toHaveLength(1);
  });

  it('sequence numbers are per job', async () => {
    const a = await insertJobAt(mig, 'received');
    const b = await insertJobAt(mig, 'received');
    const app = await connect(db.appUrl);
    try {
      const seqA: number[] = [];
      const seqB: number[] = [];
      seqA.push(await appendOne(app, a));
      seqB.push(await appendOne(app, b));
      seqA.push(await appendOne(app, a));
      seqA.push(await appendOne(app, a));
      seqB.push(await appendOne(app, b));
      expect(seqA).toEqual([1, 2, 3]);
      expect(seqB).toEqual([1, 2]);
    } finally {
      await app.end();
    }
  });

  it('state-change events share the sequence of the appended events', async () => {
    const jobId = await insertJobAt(mig, 'received');
    const app = await connect(db.appUrl);
    try {
      expect(await appendOne(app, jobId)).toBe(1);
      expect(await appendOne(app, jobId)).toBe(2);
      await app.query("SELECT transition_job($1, 'checking', NULL)", [jobId]);
      expect(await appendOne(app, jobId)).toBe(4);
    } finally {
      await app.end();
    }
    const rows = await eventRows(mig, jobId);
    expect(rows.map((r) => Number(r.seq))).toEqual([1, 2, 3, 4]);
    expect(rows[2].state).toBe('checking');
  });

  it('twenty concurrent appends interleaved with a state change stay gapless', async () => {
    const jobId = await insertJobAt(mig, 'received');
    const app = await connect(db.appUrl);
    try {
      await Promise.all([
        appendConcurrently(jobId, 19, true),
        app.query("SELECT transition_job($1, 'checking', NULL)", [jobId]),
      ]);
    } finally {
      await app.end();
    }
    const rows = await eventRows(mig, jobId);
    expect(rows.map((r) => Number(r.seq))).toEqual(range(20, 1));
    expect(rows.filter((r) => r.state === 'checking')).toHaveLength(1);
  });
});
