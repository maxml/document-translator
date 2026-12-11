import path from 'node:path';
import { spawn } from 'node:child_process';
import { createDbClient } from '../../db/src';
import {
  errCode, ledger, ledgerRows, newJob, race, reserveCall, setupLedgerEnv, settleCall, teardownLedgerEnv,
} from '../test/ledger-helpers';

// Review round 1 of the ledger: properties the review checked beyond the frozen tests.

const STAGE = 'improve';
const CAP = 100;

function committed(rows: any[]): number {
  const keys = new Set(rows.map((r) => `${r.subject_id}|${r.turn_index}|${r.stage}|${r.attempt}`));
  let total = 0;
  for (const key of keys) {
    const group = rows.filter((r) => `${r.subject_id}|${r.turn_index}|${r.stage}|${r.attempt}` === key);
    const settled = group.find((r) => r.event === 'settled' && r.cost_micros !== null);
    const reserved = group.find((r) => r.event === 'reserved');
    total += settled ? settled.cost_micros : reserved.estimated_cost_micros;
  }
  return total;
}

const outcome = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => errCode(e) ?? String(e));

describe('ledger review probes (integration)', () => {
  let env: Awaited<ReturnType<typeof setupLedgerEnv>>;
  beforeAll(async () => { env = await setupLedgerEnv(); });
  afterAll(async () => { await teardownLedgerEnv(env); });

  test('reservations that each fit alone but not together: exactly the fitting number wins, every round', async () => {
    for (let round = 0; round < 20; round++) {
      const jobId = await newJob(env);
      // 60 + 60 > 100: one of twenty wins. Half the racers share one logical call.
      const results = await race(20, (i) => reserveCall(env, {
        jobId, subjectId: i % 2 === 0 ? 'same' : `u-${i}`, stage: STAGE, estimatedCostMicros: 60, capMicros: CAP,
      }));
      const won = results.filter((r) => r.status === 'fulfilled').length;
      const refusedOther = results.filter((r) => r.status === 'rejected' && errCode(r.reason) !== 'budget_exceeded');
      expect({ round, won, refusedOther: refusedOther.length }).toEqual({ round, won: 1, refusedOther: 0 });
      expect(committed(await ledgerRows(env, jobId))).toBe(60);
    }
    for (let round = 0; round < 10; round++) {
      const jobId = await newJob(env);
      // 34 * 2 = 68 fits, 34 * 3 = 102 does not: two of thirty-five win.
      const results = await race(35, (i) => reserveCall(env, {
        jobId, subjectId: `v-${i}`, stage: STAGE, estimatedCostMicros: 34, capMicros: CAP,
      }));
      expect({ round, won: results.filter((r) => r.status === 'fulfilled').length }).toEqual({ round, won: 2 });
      expect(committed(await ledgerRows(env, jobId))).toBe(68);
    }
  });

  test('a settle above its estimate is recorded in full and blocks every later reservation, zero included', async () => {
    const jobId = await newJob(env);
    await reserveCall(env, { jobId, subjectId: 'A', stage: STAGE, estimatedCostMicros: 90, capMicros: CAP });
    await settleCall(env, { jobId, subjectId: 'A', stage: STAGE, attempt: 1, status: 'success', model: 'm-a', tokensIn: 1000, tokensOut: 0 });
    const { total } = await ledger().readJobLedger(env.app, jobId);
    expect(total.costMicros).toBe(2000); // spend above the cap is possible: the cap bounds estimates
    expect(await outcome(reserveCall(env, { jobId, subjectId: 'B', stage: STAGE, estimatedCostMicros: 0, capMicros: CAP })))
      .toBe('budget_exceeded');
  });

  test('after a worker is killed past its reservation, a fresh client reads it as possibly paid and outcome unknown', async () => {
    const jobId = await newJob(env);
    const child = spawn(
      process.execPath,
      ['-r', '@swc-node/register', path.resolve(__dirname, '../test/crash-child.ts')],
      {
        cwd: path.resolve(__dirname, '../../..'),
        env: { ...process.env, NODE_OPTIONS: '', DATABASE_URL: env.db.appUrl, JOB_ID: jobId, SUBJECT: 'k', MODE: 'after-commit' },
        stdio: 'pipe',
      },
    );
    const exited = new Promise<NodeJS.Signals | null>((resolve) => child.once('exit', (_c, s) => resolve(s)));
    try {
      await new Promise<void>((resolve, reject) => {
        let out = '';
        let err = '';
        const timer = setTimeout(() => reject(new Error(`no RESERVED; stderr=${err}`)), 60000);
        child.stderr!.on('data', (c: Buffer) => { err += c.toString(); });
        child.stdout!.on('data', (c: Buffer) => {
          out += c.toString();
          if (out.split('\n').includes('RESERVED')) { clearTimeout(timer); resolve(); }
        });
        child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`child exited ${code}; stderr=${err}`)); });
      });
    } finally {
      child.kill('SIGKILL');
    }
    expect(await exited).toBe('SIGKILL');

    const fresh = createDbClient({ url: env.db.appUrl, poolSize: 2 });
    try {
      const { stages, total } = await ledger().readJobLedger(fresh, jobId);
      expect(total).toEqual({
        logicalCalls: 1, attempts: 1, tokensIn: 0, tokensOut: 0, costMicros: 0,
        unknownCostAttempts: 0, possiblyPaidAttempts: 1, possiblyPaidMicros: 10,
      });
      expect(stages.map((s: any) => s.stage)).toEqual(['improve']);
      const later = new Date(Date.now() + 120000);
      const listed = await ledger().listOutcomeUnknown(fresh, jobId, { windowMs: 60000, now: later });
      expect(listed.map((e: any) => [e.subjectId, e.turnIndex, e.stage, e.attempt])).toEqual([['k', 0, 'improve', 1]]);
      expect(await ledger().listOutcomeUnknown(fresh, jobId, { windowMs: 60000 })).toEqual([]);
      expect(await ledger().findSettledSuccess(fresh, { jobId, subjectId: 'k', stage: 'improve' })).toBeNull();
    } finally {
      await fresh.$disconnect();
    }
  });
});
