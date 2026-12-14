import {
  type WorkerEnv,
  blockRows,
  enqueueUnit,
  itemRow,
  openGate,
  seedUnitJob,
  setupWorkerEnv,
  settledSuccesses,
  sleep,
  snapshot,
  spawnWorker,
  teardownWorkerEnv,
  turnRows,
  unitRow,
  waitFor,
} from "./test/worker-helpers";

let env: WorkerEnv | undefined;

afterEach(async () => {
  await teardownWorkerEnv(env);
  env = undefined;
});

const points = ["settled", "turns", "blocks", "completion"];
const variants = ["completed", "running"];
const cases: Array<[string, string]> = points.flatMap((p) =>
  variants.map((v): [string, string] => [p, v]),
);

describe("a paused worker is refused at each of three points of a handler in both variants and the other worker's result stands", () => {
  test.each(cases)(
    "%s / other worker %s",
    async (point, variant) => {
      const run = await setupWorkerEnv();
      env = run;
      const seed = await seedUnitJob(run);
      const unitId = seed.unitIds[0];
      const stale = spawnWorker(run);
      await stale.waitReady();
      const itemId = await enqueueUnit(run, seed, 0, {
        mode: "staged",
        documentId: seed.documentId,
        pausePoint: point,
        holdSecond: variant === "running",
      });

      // Pause the first worker at its gate
      await stale.waitEvent(
        (e) => e.ev === "POINT" && e.name === point && e.itemId === itemId,
      );
      stale.signal("SIGSTOP");

      // The second worker takes the item over after the expiry
      const second = spawnWorker(run);
      await second.waitReady();
      if (variant === "completed") {
        await second.waitEvent(
          (e) => e.ev === "DONE" && e.itemId === itemId,
          90_000,
        );
      } else {
        await second.waitEvent(
          (e) => e.ev === "POINT" && e.name === "second" && e.itemId === itemId,
          90_000,
        );
        const mid = await itemRow(run, itemId);
        expect(mid?.state).toBe("active");
        expect(mid?.retry_count).toBe(1);
      }
      const before = await snapshot(run, seed.jobId, seed.documentId, itemId);

      // Resume the stale worker; its write must be refused
      await openGate(run, "stale.go");
      stale.signal("SIGCONT");
      const refused = await stale.waitEvent((e) => e.ev === "STALE", 30_000);
      expect(refused.code).toBe("stale_attempt");
      expect(refused.heldRetryCount).toBe(0);
      expect(refused.currentRetryCount).toBe(1);
      expect(refused.itemId).toBe(itemId);
      const line = await waitFor(async () =>
        stale.output.split("\n").find((l) => l.includes('"event":"stale_attempt"')),
      );
      const logged = JSON.parse(String(line));
      expect(logged.heldRetryCount).toBe(0);
      expect(logged.currentRetryCount).toBe(1);
      expect(logged.itemId).toBe(itemId);

      // Nothing of the stale attempt was committed
      await sleep(1500);
      const after = await snapshot(run, seed.jobId, seed.documentId, itemId);
      expect(after).toBe(before);

      if (variant === "running") {
        await openGate(run, "second.go");
        await second.waitEvent(
          (e) => e.ev === "DONE" && e.itemId === itemId,
          60_000,
        );
      }

      // Final state
      expect((await itemRow(run, itemId))?.state).toBe("completed");
      expect((await unitRow(run, unitId)).state).toBe("done");
      const settled = await settledSuccesses(run, seed.jobId, unitId);
      expect(settled.map((s) => s.turn_index).sort((a, b) => a - b)).toEqual([0, 1, 2]);
      const turns = await turnRows(run, seed.jobId);
      expect(turns).toHaveLength(3);
      for (const t of turns) {
        expect(t.text).toBe("p" + t.attempt + "-t" + t.turn_index);
      }
      expect(await blockRows(run, seed.documentId)).toHaveLength(2);

      // Attempt 0 stopped at the gate; attempt 1 is the second worker's
      const turnsBefore = (JSON.parse(before).turns as Array<{ attempt: number }>).filter(
        (r) => r.attempt === 0,
      );
      expect(turns.filter((r) => r.attempt === 0)).toEqual(turnsBefore);
      for (const t of turns.filter((r) => r.attempt === 1)) {
        expect(t.text.startsWith("p1-")).toBe(true);
      }
    },
    240_000,
  );
});

test(
  "the stale worker enters its fenced write before the expiry and reaches it after: nothing is delivered twice",
  async () => {
    const run = await setupWorkerEnv();
    env = run;
    const seed = await seedUnitJob(run);
    const unitId = seed.unitIds[0];
    const stale = spawnWorker(run);
    await stale.waitReady();
    const itemId = await enqueueUnit(run, seed, 0, {
      mode: "staged",
      documentId: seed.documentId,
      pausePoint: "in-fence",
    });
    await stale.waitEvent(
      (e) => e.ev === "POINT" && e.name === "in-fence" && e.itemId === itemId,
    );
    // Stop at once: the pause begins inside the open fenced transaction
    stale.signal("SIGSTOP");

    const second = spawnWorker(run);
    await second.waitReady();
    const { QUEUE_EXPIRY_S, QUEUE_SUPERVISION_INTERVAL_S } = run.deadlines.base;
    const window = (QUEUE_EXPIRY_S + QUEUE_SUPERVISION_INTERVAL_S + 4) * 1000;
    await sleep(window);

    // The stopped worker is still inside its write: the item stays held
    const held = await itemRow(run, itemId);
    expect(held?.state).toBe("active");
    expect(held?.retry_count).toBe(0);
    expect(
      second.events.filter((e) => e.ev === "HANDLE" && e.itemId === itemId),
    ).toHaveLength(0);
    expect(
      stale.events.filter((e) => e.ev === "CALL" && e.itemId === itemId && e.turn === 1),
    ).toHaveLength(1);

    await openGate(run, "stale.go");
    stale.signal("SIGCONT");
    await waitFor(
      async () => (await itemRow(run, itemId))?.state === "completed",
      { timeoutMs: 120_000 },
    );

    const settled = await settledSuccesses(run, seed.jobId, unitId);
    expect(settled.map((s) => s.turn_index).sort((a, b) => a - b)).toEqual([0, 1, 2]);
    expect((await unitRow(run, unitId)).failure_count).toBe(0);
    expect((await unitRow(run, unitId)).state).toBe("done");
  },
  300_000,
);
