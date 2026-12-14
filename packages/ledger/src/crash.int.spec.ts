import path from 'node:path';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { setupLedgerEnv, teardownLedgerEnv, ledger, newJob, reserveCall, settleCall, ledgerRows } from '../test/ledger-helpers';

// Loaded lazily so a missing package fails the test that uses it, not the whole suite.
const api: any = { findSettledSuccess: (...args: unknown[]) => ledger().findSettledSuccess(...args) };

const exits = new WeakMap<ChildProcess, NodeJS.Signals | null>();

function spawnChild(env: any, jobId: string, subject: string, mode: 'after-commit' | 'in-transaction') {
  const expected = mode === 'after-commit' ? 'RESERVED' : 'HOLDING';
  const child = spawn(
    process.execPath,
    ['-r', '@swc-node/register', path.resolve(__dirname, '../test/crash-child.ts')],
    {
      cwd: path.resolve(__dirname, '../../..'),
      env: { ...process.env, NODE_OPTIONS: '', DATABASE_URL: env.db.appUrl, JOB_ID: jobId, SUBJECT: subject, MODE: mode },
      stdio: 'pipe',
    },
  );
  child.once('exit', (_code, signal) => exits.set(child, signal));
  let stderr = '';
  let pending = '';
  const ready = new Promise<void>((resolve, reject) => {
    let timer: NodeJS.Timeout;
    const cleanup = () => {
      clearTimeout(timer);
      child.removeListener('exit', onExit);
      child.removeListener('error', onError);
    };
    const fail = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      fail(new Error(`Child exited before ${expected}; code=${code}; signal=${signal}; stderr=${stderr}`));
    };
    const onError = (error: Error) => fail(new Error(`Child error before ${expected}: ${error}; stderr=${stderr}`));
    child.stderr!.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.stdout!.on('data', (chunk: Buffer) => {
      pending += chunk.toString();
      const lines = pending.split('\n');
      pending = lines.pop()!;
      for (const line of lines) {
        if (line.replace(/\r$/, '') === expected) {
          cleanup();
          resolve();
          return;
        }
      }
    });
    timer = setTimeout(() => fail(new Error(`Timed out waiting for ${expected}; stderr=${stderr}`)), 60_000);
    child.once('exit', onExit);
    child.once('error', onError);
  });
  return { child, ready };
}

function killAndWait(child: ChildProcess): Promise<NodeJS.Signals | null> {
  if (exits.has(child)) return Promise.resolve(exits.get(child)!);
  return new Promise((resolve) => {
    child.once('exit', (_code, signal) => resolve(signal));
    child.kill('SIGKILL');
  });
}

describe('ledger crash recovery', () => {
  test('a worker killed with SIGKILL after it reserved is followed by a new attempt', async () => {
    const env = await setupLedgerEnv();
    let child: ChildProcess | undefined;
    try {
      const jobId = await newJob(env);
      const spawned = spawnChild(env, jobId, 'u-crash', 'after-commit');
      child = spawned.child;
      await spawned.ready;
      expect(await killAndWait(child)).toBe('SIGKILL');

      const rows = await ledgerRows(env, jobId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ event: 'reserved', attempt: 1 });
      expect(rows.some((row: any) => row.event !== 'reserved')).toBe(false);
      expect(await api.findSettledSuccess(env.app, {
        jobId, subjectId: 'u-crash', stage: 'improve',
      }) ?? null).toBeNull();

      const next = await reserveCall(env, {
        jobId, subjectId: 'u-crash', stage: 'improve',
        estimatedCostMicros: 10, capMicros: 1000000,
      });
      expect(next.attempt).toBe(2);
      await settleCall(env, {
        jobId, subjectId: 'u-crash', stage: 'improve', attempt: 2, status: 'success',
      });
      const settled = await api.findSettledSuccess(env.app, {
        jobId, subjectId: 'u-crash', stage: 'improve',
      });
      expect(settled).toMatchObject({ attempt: 2 });
    } finally {
      if (child) await killAndWait(child);
      await teardownLedgerEnv(env);
    }
  });

  test('a worker killed with SIGKILL inside its transaction leaves no row and no lock', async () => {
    const env = await setupLedgerEnv();
    let child: ChildProcess | undefined;
    try {
      const jobId = await newJob(env);
      const spawned = spawnChild(env, jobId, 'u-tx', 'in-transaction');
      child = spawned.child;
      await spawned.ready;
      expect(await killAndWait(child)).toBe('SIGKILL');
      expect(await ledgerRows(env, jobId)).toHaveLength(0);

      let timer: NodeJS.Timeout | undefined;
      const next = await Promise.race([
        reserveCall(env, {
          jobId, subjectId: 'u-tx', stage: 'improve',
          estimatedCostMicros: 10, capMicros: 1000000,
        }),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('reserve timed out')), 20_000);
        }),
      ]).finally(() => {
        if (timer) clearTimeout(timer);
      });
      expect(next.attempt).toBe(1);
    } finally {
      if (child) await killAndWait(child);
      await teardownLedgerEnv(env);
    }
  });
});
