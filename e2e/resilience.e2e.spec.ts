// Resilience on the real compose stack: containers are killed and restarted in the middle of a translation,
// hostile files go through the real API. Nothing may hang, be lost or be corrupted.
// One stack per run; every scenario uses its own documents (unique text, so the engine memo cannot hide a repeat).
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { missingEmails, missingNumbers } from './support/pdf-checks';
import {
  type Probe,
  type User,
  clearEngineScript, engineRequests, expectedOutput, isRunning, kill, killRecorded, makeDoc, output, outputBytes, pdfText,
  probeStatus, raw, recordContainers, registerUser, restart, slowEngine, sleep, sql, start, startRecorded, startStack, status,
  stopStack, submit, upAll, upload, waitTerminal, waitUnits, workerFiles,
} from './support/stack';

const UNITS = 24;
const ENGINE_DELAY_MS = 700; // 24 units take about 17 s: a kill after 5 settled units lands inside the document
const FINISH_DEADLINE_MS = 240000; // stated bound: a killed or restarted component and the job is done within 4 minutes

let alice: User;
let bob: User;
let n = 0;
const fresh = (label: string) => makeDoc(`${label}${(n += 1)}`, UNITS);

/** Requests of `q` texts sent to the engine since `from`, grouped: how often each unit was asked for. */
function counts(requests: string[], units: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const q of requests) if (units.includes(q)) m.set(q, (m.get(q) ?? 0) + 1);
  return m;
}

/**
 * The job ended `succeeded`, the output is byte-equal to an uninterrupted run, every unit reached the engine,
 * and at most `inFlight` units were sent again (the calls that were open when the kill happened).
 */
async function expectCleanFinish(
  user: User,
  id: string,
  doc: { source: string; units: string[] },
  requestsBeforeKill: number,
  settledAtKill: number,
  label: string,
): Promise<void> {
  const end = await waitTerminal(user, id, FINISH_DEADLINE_MS);
  expect(end.state).toBe('succeeded');
  expect(end.units).toEqual({ done: doc.units.length, dead: 0, total: doc.units.length });
  expect(await output(user, id)).toBe(expectedOutput(doc));
  const all = counts(engineRequests(), doc.units);
  const asked = [...all.values()].reduce((a, b) => a + b, 0);
  expect(all.size).toBe(doc.units.length); // no unit lost
  const repeats = asked - doc.units.length;
  const inFlight = requestsBeforeKill - settledAtKill;
  console.log(`${label}: settled before kill=${settledAtKill}, engine requests before kill=${requestsBeforeKill}, engine requests total=${asked}, repeated=${repeats}, allowed(in flight)=${inFlight}`);
  expect(repeats).toBeLessThanOrEqual(Math.max(inFlight, 0));
}

/** Waits for 5 settled units, then requires the job to be running with at least one unit still pending. */
async function expectMidRun(user: User, id: string): Promise<void> {
  await waitUnits(user, id, 5);
  const s = await status(user, id);
  expect(s).toBeDefined();
  expect(['succeeded', 'failed', 'cancelled', 'expired']).not.toContain(s!.state);
  expect(s!.units.done).toBeLessThan(s!.units.total);
}

beforeAll(async () => {
  await startStack();
  slowEngine(ENGINE_DELAY_MS);
  alice = await registerUser('alice');
  bob = await registerUser('bob');
  // Preflight: a refusal such as 507 storage_full would make every scenario below meaningless. Fail the suite loudly.
  const probe = await upload(alice, `preflight-${Date.now()}`, makeDoc('preflight', 2).source);
  if (probe.status !== 202) throw new Error(`preflight upload refused: ${probe.status} ${probe.body}; the scenarios cannot run`);
}, 1560000);

afterAll(() => stopStack(), 400000);

describe('uninterrupted baseline', () => {
  it('produces the output the other scenarios compare with, byte for byte', async () => {
    const doc = fresh('base');
    const t0 = Date.now();
    const id = await submit(alice, `base-${Date.now()}`, doc.source);
    const end = await waitTerminal(alice, id, FINISH_DEADLINE_MS);
    expect(end.state).toBe('succeeded');
    expect(await output(alice, id)).toBe(expectedOutput(doc));
    expect(counts(engineRequests(), doc.units).size).toBe(UNITS + 1);
    console.log(`baseline: ${UNITS + 1} units in ${Date.now() - t0} ms`);
  });
});

describe('kills and restarts in the middle of a translation', () => {
  /**
   * Starts a job, waits for 5 settled units, kills the worker, reads the settled count (it cannot move with the worker
   * down), optionally kills the rest of the stack, then brings everything back and checks the finish.
   */
  async function runWith(label: string, user: User, wholeStack: boolean): Promise<void> {
    const doc = fresh(label);
    const id = await submit(user, `${label}-${Date.now()}`, doc.source);
    await waitUnits(user, id, 5);
    kill('worker');
    // The worker is down: the job must be running with a unit settled and a unit still pending, or the kill proves nothing.
    const atKill = await status(user, id);
    expect(atKill).toBeDefined();
    expect(atKill!.state).not.toBe('succeeded');
    expect(atKill!.units.done).toBeGreaterThan(0);
    expect(atKill!.units.done).toBeLessThan(atKill!.units.total);
    const settled = atKill!.units.done;
    // Only this document's requests: counting every request of the run would inflate the allowance for repeats.
    const before = [...counts(engineRequests(), doc.units).values()].reduce((a, b) => a + b, 0);
    if (wholeStack) kill();
    if (wholeStack) upAll();
    else start('worker');
    await expectCleanFinish(user, id, doc, before, settled, label);
  }

  it('worker killed mid-run and started again', async () => {
    await runWith('killworker', alice, false);
  });

  it('whole stack killed mid-run and started again with the volumes kept', async () => {
    await runWith('killstack', alice, true);
  });

  it('PostgreSQL restarted mid-run', async () => {
    const doc = fresh('pg');
    const id = await submit(alice, `pg-${Date.now()}`, doc.source);
    await expectMidRun(alice, id);
    restart('postgres');
    const end = await waitTerminal(alice, id, FINISH_DEADLINE_MS);
    expect(end.state).toBe('succeeded');
    expect(await output(alice, id)).toBe(expectedOutput(doc));
    // Nothing was lost: every unit reached the engine; repeats are bounded by the calls open at the restart.
    const all = counts(engineRequests(), doc.units);
    const repeats = [...all.values()].reduce((a, b) => a + b, 0) - doc.units.length;
    console.log(`postgres restart: repeated engine requests=${repeats}`);
    expect(all.size).toBe(doc.units.length);
    expect(repeats).toBeLessThanOrEqual(2);
  });

  it('engine restarted mid-run', async () => {
    const doc = fresh('eng');
    const id = await submit(alice, `eng-${Date.now()}`, doc.source);
    await expectMidRun(alice, id);
    restart('engine-stand-in');
    slowEngine(ENGINE_DELAY_MS); // the scripted delay lives in the stand-in's memory
    const end = await waitTerminal(alice, id, FINISH_DEADLINE_MS);
    expect(end.state).toBe('succeeded');
    expect(await output(alice, id)).toBe(expectedOutput(doc));
    const all = counts(engineRequests(), doc.units);
    const repeats = [...all.values()].reduce((a, b) => a + b, 0) - doc.units.length;
    console.log(`engine restart: repeated engine requests=${repeats}`);
    expect(all.size).toBe(doc.units.length);
    expect(repeats).toBeLessThanOrEqual(2);
  });
});

describe('a PDF killed in the middle of its translation', () => {
  // The real PDF engine with the translation engine stand-in. Each case translates the fixture into its own target
  // language, so the memo of one case cannot answer the strings of the other.
  const FIXTURE = resolve(__dirname, '..', 'tools', 'probes', 'pdf-engine', 'fixtures', 'short.pdf');
  // Slower than the Markdown cases: the PDF engine sends its strings concurrently, and the kill must land among them.
  const PDF_ENGINE_DELAY_MS = 2500;
  // The engine's start-up (layout models on the CPU) comes before its first string.
  const FIRST_STRINGS_MS = 600000;
  // Stated bound after a kill: the run deadline of a three-page PDF (360 s start-up and 15 s a page), the 60 s in which a
  // killed worker's item is handed out again, and the slack of a second run. The job's own deadline is far longer (the
  // intake does not know the page count, so it allows for the page ceiling); the job must also end before that.
  const PDF_FINISH_MS = 600000;
  const RESULTS = '/data/results';
  const TEMP_DIRS = ['/data/results/.nest-storage/tmp', '/data/uploads/.nest-storage/tmp'];
  // Every code the product documents: the keys of the message catalogues, which hold a message and a next step for each.
  const ERRORS_DIR = resolve(__dirname, '..', 'packages', 'shared-types', 'src', 'errors');
  const documented = new Set(
    readdirSync(ERRORS_DIR)
      .filter((file) => file.endsWith('.messages.json'))
      .flatMap((file) => Object.keys(JSON.parse(readFileSync(resolve(ERRORS_DIR, file), 'utf8')) as Record<string, unknown>)),
  );

  const engineSettled = (id: string): number =>
    Number(sql(`select count(*) from ledger_events where job_id = '${id}' and stage = 'engine' and event = 'settled' and status = 'success'`));
  const resultFiles = (): string[] =>
    workerFiles(RESULTS).filter((file) => !file.startsWith('.nest-storage/')).map((file) => file.split('/').pop() as string);
  /**
   * Objects of the result store that no document names. Other jobs of the stack (the preflight upload) may store their
   * outputs while a case runs, so the check is against every output key, not against what this case added.
   */
  function orphanResults(): string[] {
    const named = new Set(sql('select output_key from documents where output_key is not null').split('\n').filter((k) => k !== ''));
    return resultFiles().filter((file) => !named.has(file));
  }

  /** Engine requests since `from` (an index into the stand-in log): the total and how many asked a text already asked. */
  function requestsSince(from: number): { total: number; repeats: number; texts: string[] } {
    const texts = engineRequests().slice(from);
    return { total: texts.length, repeats: texts.length - new Set(texts).size, texts };
  }

  /**
   * Submits the fixture and waits until the engine has settled `settled` of its strings with the job still running:
   * the evidence that the PDF is being translated, not only queued or laid out.
   */
  async function submitAndWaitForStrings(label: string, target: string, settled: number): Promise<{ id: string; from: number }> {
    const from = engineRequests().length;
    const accepted = await upload(alice, `${label}-${Date.now()}`, readFileSync(FIXTURE), 'short.pdf', 'application/pdf', `targetLanguage=${target}&sourceLanguage=en`);
    if (accepted.status !== 202) throw new Error(`POST /jobs -> ${accepted.status} ${accepted.body}`);
    const id = accepted.json!.id as string;
    const end = Date.now() + FIRST_STRINGS_MS;
    for (;;) {
      const s = await status(alice, id);
      if (s && ['succeeded', 'failed', 'cancelled', 'expired'].includes(s.state)) {
        throw new Error(`job ${id} ended (${s.state} ${String(s.error_code)}) before ${settled} strings were settled: nothing to kill into`);
      }
      if (s?.state === 'running' && engineSettled(id) >= settled) return { id, from };
      if (Date.now() > end) throw new Error(`job ${id} had fewer than ${settled} settled strings after ${FIRST_STRINGS_MS} ms`);
      await sleep(250);
    }
  }

  /** The job's own deadline, from its row: the status must be terminal by then. */
  const deadlineOf = (id: string): number => Number(sql(`select floor(extract(epoch from deadline_at) * 1000) from jobs where id = '${id}'`));

  /** No queue item of the job is left open, no memo claim of its items is left, and no subject was charged twice. */
  function expectNothingLeft(id: string, label: string): void {
    const items = sql(`select state || ':' || retry_count from pgboss.job where data->>'jobId' = '${id}' order by created_on`);
    console.log(`${label}: queue items of the job (state:retry_count) = ${items.split('\n').join(', ')}`);
    expect(sql(`select count(*) from pgboss.job where data->>'jobId' = '${id}' and state <> 'completed'`)).toBe('0');
    expect(sql(`select count(*) from translation_memo_claim where item_id in (select id::text from pgboss.job where data->>'jobId' = '${id}')`)).toBe('0');
    // A subject settled as a success twice is a double charge: one string paid for in two attempts.
    expect(sql(`select count(*) from (select subject_id from ledger_events where job_id = '${id}' and event = 'settled' and status = 'success' group by subject_id, stage, turn_index having count(*) > 1) twice`)).toBe('0');
    const open = sql(`select count(*) from ledger_events r where r.job_id = '${id}' and r.event = 'reserved' and not exists (select 1 from ledger_events s where s.job_id = r.job_id and s.subject_id = r.subject_id and s.stage = r.stage and s.turn_index = r.turn_index and s.attempt = r.attempt and s.event = 'settled')`);
    console.log(`${label}: reservations never settled (calls open at the kill) = ${open}`);
    for (const dir of TEMP_DIRS) expect({ dir, files: workerFiles(dir) }).toEqual({ dir, files: [] });
  }

  /** A readable PDF of the fixture's three pages, translated by the stand-in, with every number and address kept. */
  async function expectValidPdf(id: string): Promise<void> {
    const pdf = await outputBytes(alice, id);
    expect(pdf.status).toBe(200);
    expect(pdf.contentType).toMatch(/^application\/pdf/);
    expect(pdf.bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const source = pdfText(readFileSync(FIXTURE));
    const result = pdfText(pdf.bytes);
    expect(result.pages).toBe(source.pages);
    expect(result.text).toContain('stand-in');
    expect(missingNumbers(source.text, result.text)).toEqual([]);
    expect(missingEmails(source.text, result.text)).toEqual([]);
  }

  beforeAll(() => {
    clearEngineScript();
    slowEngine(PDF_ENGINE_DELAY_MS);
  });

  afterAll(() => {
    clearEngineScript();
    slowEngine(ENGINE_DELAY_MS);
  });

  it('worker killed (SIGKILL) while the PDF engine is asking for strings, started again: one valid PDF, nothing left over, nothing charged twice', async () => {
    const label = 'pdfkillworker';
    const resultsBefore = resultFiles();
    const t0 = Date.now();
    const { id, from } = await submitAndWaitForStrings(label, 'uk', 3);
    kill('worker');
    // The worker is down, so nothing settles now: the job is running and its run has strings still to come.
    const atKill = await status(alice, id);
    expect(atKill?.state).toBe('running');
    const settled = engineSettled(id);
    const before = requestsSince(from).total;
    const killedAt = Date.now();
    start('worker');
    const end = await waitTerminal(alice, id, PDF_FINISH_MS);
    expect({ state: end.state, error_code: end.error_code }).toEqual({ state: 'succeeded', error_code: null });
    expect(Date.now()).toBeLessThan(deadlineOf(id));
    const after = requestsSince(from);
    console.log(`${label}: settled at kill=${settled}, engine requests before kill=${before}, total=${after.total}, repeated=${after.repeats}, allowed(in flight)=${before - settled}, kill after ${killedAt - t0} ms, done ${Date.now() - killedAt} ms after the kill`);
    // The kill landed inside the translation: strings were asked for after it.
    expect(after.total).toBeGreaterThan(before);
    // Only the calls open at the kill may be asked again.
    expect(after.repeats).toBeLessThanOrEqual(Math.max(before - settled, 0));
    await expectValidPdf(id);
    // Exactly one result: the job names one object, the store gained it, and the store holds no object nobody names.
    const keys = sql(`select output_key from documents where job_id = '${id}' and output_key is not null`).split('\n').filter((k) => k !== '');
    expect(keys).toHaveLength(1);
    const gained = resultFiles().filter((file) => !resultsBefore.includes(file));
    expect(gained).toContain(keys[0]);
    expect(orphanResults()).toEqual([]);
    expectNothingLeft(id, label);
  }, FIRST_STRINGS_MS + PDF_FINISH_MS + 120000);

  it('PDF engine killed (SIGKILL) mid-run and started again: the job succeeds, or fails with a documented code, by its deadline', async () => {
    const label = 'pdfkillengine';
    const resultsBefore = resultFiles();
    const { id, from } = await submitAndWaitForStrings(label, 'de', 3);
    kill('pdf-engine');
    const settled = engineSettled(id);
    const before = requestsSince(from).total;
    const killedAt = Date.now();
    start('pdf-engine');
    const deadline = deadlineOf(id);
    const end = await waitTerminal(alice, id, PDF_FINISH_MS);
    const after = requestsSince(from);
    console.log(`${label}: ended ${end.state} ${String(end.error_code)} ${Date.now() - killedAt} ms after the kill (job deadline ${deadline - killedAt} ms after it), settled at kill=${settled}, engine requests before kill=${before}, total=${after.total}, repeated=${after.repeats}`);
    expect(Date.now()).toBeLessThan(deadline);
    expect(['succeeded', 'failed']).toContain(end.state);
    // The strings already settled are in the memo: a new run of the engine asks only the open calls again.
    expect(after.repeats).toBeLessThanOrEqual(Math.max(before - settled, 0));
    const keys = sql(`select output_key from documents where job_id = '${id}' and output_key is not null`).split('\n').filter((k) => k !== '');
    const gained = resultFiles().filter((file) => !resultsBefore.includes(file));
    if (end.state === 'succeeded') {
      expect(end.error_code).toBeNull();
      await expectValidPdf(id);
      expect(keys).toHaveLength(1);
      expect(gained).toContain(keys[0]);
    } else {
      // A failure names a code the product documents, with a message and a next step, and leaves no output behind.
      expect(documented.has(String(end.error_code))).toBe(true);
      expect(keys).toEqual([]);
    }
    expect(orphanResults()).toEqual([]);
    expectNothingLeft(id, label);
  }, FIRST_STRINGS_MS + PDF_FINISH_MS + 120000);

  /** Waits until the API answers its liveness endpoint again. */
  async function waitApiUp(deadlineMs = 90000): Promise<void> {
    const end = Date.now() + deadlineMs;
    for (;;) {
      try {
        if ((await raw('/healthz/live')).status === 200) return;
      } catch {
        // still down
      }
      if (Date.now() > end) throw new Error(`the API did not answer /healthz/live within ${deadlineMs} ms\n${logs(['api'])}`);
      await sleep(500);
    }
  }

  /** The job's state changes in order, from its history rows (each state once, in the lifecycle order). */
  const historyStates = (id: string): string[] =>
    sql(`select state from job_events where job_id = '${id}' and state is not null order by seq`).split('\n').filter((s) => s !== '');

  /** One output object named by the job, the store holds nothing nobody names, nothing is charged or queued twice. */
  function expectOneResult(id: string, resultsBefore: string[]): void {
    const keys = sql(`select output_key from documents where job_id = '${id}' and output_key is not null`).split('\n').filter((k) => k !== '');
    expect(keys).toHaveLength(1);
    expect(resultFiles().filter((file) => !resultsBefore.includes(file))).toContain(keys[0]);
    expect(orphanResults()).toEqual([]);
  }

  it('API killed (SIGKILL) while the PDF is translated: the worker goes on, polling gets connection errors only, the restarted API serves the one valid PDF', async () => {
    const label = 'pdfkillapi';
    recordContainers('api');
    const resultsBefore = resultFiles();
    const { id, from } = await submitAndWaitForStrings(label, 'fr', 3);
    const beforeKill = await status(alice, id);
    expect(beforeKill?.state).toBe('running');
    const settledAtKill = engineSettled(id);
    killRecorded('api');
    expect(isRunning('api')).toBe(false);
    // The outage: the client keeps asking. Every answer must be a connection error: no half answer, no invented state.
    // Meanwhile the worker must keep settling strings (the API is not part of the translation).
    const probes: Probe[] = [];
    const outageEnd = Date.now() + 60000;
    // At least five probes, whatever the database answers in between (a settled-count query can be slow on a loaded host).
    do {
      probes.push(await probeStatus(alice, id));
      await sleep(400);
    } while ((probes.length < 5 || engineSettled(id) < settledAtKill + 3) && Date.now() < outageEnd);
    const settledDuringOutage = engineSettled(id);
    const stateDuringOutage = sql(`select state from jobs where id = '${id}'`);
    console.log(`${label}: probes during the outage=${probes.length}, kinds=${[...new Set(probes.map((p) => JSON.stringify(p)))].join(' ')}, settled at kill=${settledAtKill}, at restart=${settledDuringOutage}, job state in the database=${stateDuringOutage}`);
    expect(probes.length).toBeGreaterThan(0);
    expect(probes.every((p) => p.kind === 'network')).toBe(true);
    expect(settledDuringOutage).toBeGreaterThan(settledAtKill);
    expect(stateDuringOutage).toBe('running');
    startRecorded('api');
    await waitApiUp();
    // The same session cookie works against the restarted API (sessions are server-side), and the count never goes back.
    const after = await probeStatus(alice, id);
    expect(after.kind).toBe('http');
    if (after.kind === 'http') {
      expect(after.status).toBe(200);
      expect(after.done ?? 0).toBeGreaterThanOrEqual(beforeKill!.units.done);
    }
    const end = await waitTerminal(alice, id, PDF_FINISH_MS);
    expect({ state: end.state, error_code: end.error_code }).toEqual({ state: 'succeeded', error_code: null });
    expect(Date.now()).toBeLessThan(deadlineOf(id));
    await expectValidPdf(id); // status and download both went through the restarted API
    const total = requestsSince(from);
    console.log(`${label}: engine requests total=${total.total}, repeated=${total.repeats}, history=${historyStates(id).join('>')}`);
    // The worker never stopped: no string is asked for twice, no unit is processed a second time.
    expect(total.repeats).toBe(0);
    expect(historyStates(id)).toEqual([...new Set(historyStates(id))]);
    expect(historyStates(id).at(-1)).toBe('succeeded');
    expectOneResult(id, resultsBefore);
    expectNothingLeft(id, label);
    // No queue item was retried: nobody but the worker touches the queue.
    expect(sql(`select count(*) from pgboss.job where data->>'jobId' = '${id}' and retry_count > 0`)).toBe('0');
  }, FIRST_STRINGS_MS + PDF_FINISH_MS + 180000);

  it('API, worker and PDF engine killed together (SIGKILL) while the PDF is translated, PostgreSQL kept: all started again, one valid PDF, no duplicate output', async () => {
    const label = 'pdfkillall';
    recordContainers('api', 'worker', 'pdf-engine');
    const resultsBefore = resultFiles();
    const { id, from } = await submitAndWaitForStrings(label, 'pl', 3);
    killRecorded('api', 'worker', 'pdf-engine');
    for (const service of ['api', 'worker', 'pdf-engine']) expect(isRunning(service)).toBe(false);
    // The app host is down; the job is in the database, running, with strings settled and strings to come.
    expect(sql(`select state from jobs where id = '${id}'`)).toBe('running');
    const settled = engineSettled(id);
    expect(settled).toBeGreaterThan(0);
    const before = requestsSince(from).total;
    const killedAt = Date.now();
    startRecorded('pdf-engine', 'worker', 'api');
    await waitApiUp();
    const end = await waitTerminal(alice, id, PDF_FINISH_MS);
    const after = requestsSince(from);
    console.log(`${label}: ended ${end.state} ${String(end.error_code)} ${Date.now() - killedAt} ms after the kill, settled at kill=${settled}, engine requests before kill=${before}, total=${after.total}, repeated=${after.repeats}, allowed(in flight)=${before - settled}, history=${historyStates(id).join('>')}`);
    expect({ state: end.state, error_code: end.error_code }).toEqual({ state: 'succeeded', error_code: null });
    expect(Date.now()).toBeLessThan(deadlineOf(id));
    expect(after.total).toBeGreaterThan(before);
    expect(after.repeats).toBeLessThanOrEqual(Math.max(before - settled, 0));
    await expectValidPdf(id);
    expect(historyStates(id).at(-1)).toBe('succeeded');
    expectOneResult(id, resultsBefore);
    expectNothingLeft(id, label);
  }, FIRST_STRINGS_MS + PDF_FINISH_MS + 180000);
});

describe('concurrent and repeated submissions', () => {
  it('two users submit at once: both finish, each with its own output, neither sees the other job', async () => {
    const a = fresh('alice');
    const b = fresh('bob');
    const [ida, idb] = await Promise.all([
      submit(alice, `two-a-${Date.now()}`, a.source),
      submit(bob, `two-b-${Date.now()}`, b.source),
    ]);
    expect(ida).not.toBe(idb);
    const [ea, eb] = await Promise.all([waitTerminal(alice, ida, FINISH_DEADLINE_MS), waitTerminal(bob, idb, FINISH_DEADLINE_MS)]);
    expect([ea.state, eb.state]).toEqual(['succeeded', 'succeeded']);
    expect(await output(alice, ida)).toBe(expectedOutput(a));
    expect(await output(bob, idb)).toBe(expectedOutput(b));
    expect((await raw(`/jobs/${ida}`, {}, bob)).status).toBe(404);
    expect((await raw(`/jobs/${idb}/output`, {}, alice)).status).toBe(404);
  });

  it('the same idempotency key sent three times at once makes one job and one translation', async () => {
    const doc = fresh('idem');
    const key = `idem-${Date.now()}`;
    const results = await Promise.all([1, 2, 3].map(() => upload(alice, key, doc.source)));
    const ok = results.filter((r) => r.status === 202);
    // A request that loses the race may be told to retry (409 key in use); none may create a second job.
    for (const r of results) expect([202, 409]).toContain(r.status);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    const ids = new Set(ok.map((r) => r.json!.id as string));
    expect(ids.size).toBe(1);
    const id = [...ids][0]!;
    const again = await upload(alice, key, doc.source);
    expect(again.status).toBe(202);
    expect(again.json!.id).toBe(id);
    expect((await waitTerminal(alice, id, FINISH_DEADLINE_MS)).state).toBe('succeeded');
    expect(await output(alice, id)).toBe(expectedOutput(doc));
    const all = counts(engineRequests(), doc.units);
    expect([...all.values()].every((c) => c === 1)).toBe(true);
    expect(sql(`select count(*) from jobs where idempotency_key = '${key}'`)).toBe('1');
  });

  it('the same key with another file is refused as a conflict and creates nothing', async () => {
    const key = `conflict-${Date.now()}`;
    const first = fresh('c1');
    const id = await submit(alice, key, first.source);
    const second = await upload(alice, key, fresh('c2').source);
    expect(second.status).toBe(409);
    expect(second.json?.code).toBe('idempotency_conflict');
    expect(sql(`select count(*) from jobs where idempotency_key = '${key}'`)).toBe('1');
    await waitTerminal(alice, id, FINISH_DEADLINE_MS);
  });
});

describe('hostile files through the real API', () => {
  const cases: Array<{ name: string; status: number; code: string; send: () => Promise<Awaited<ReturnType<typeof upload>>> }> = [
    { name: 'empty file', status: 400, code: 'empty_file', send: () => upload(bob, `h-empty-${Date.now()}`, '', 'empty.md') },
    {
      name: 'text over the plan size (171000 bytes)',
      status: 422,
      code: 'text_size_limit',
      send: () => upload(bob, `h-plan-${Date.now()}`, `# Big\n\n${'word '.repeat(34200)}\n`, 'big.md'),
    },
    {
      name: 'over the server ceiling (28 MiB)',
      status: 413,
      code: 'upload_too_large',
      send: () => upload(bob, `h-huge-${Date.now()}`, Buffer.alloc(28 * 1024 * 1024, 0x61), 'huge.md'),
    },
    {
      name: 'binary content named .md',
      status: 422,
      code: 'binary_in_text',
      send: () => upload(bob, `h-bin-${Date.now()}`, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]), 'fake.md'),
    },
    {
      name: 'unsupported type',
      status: 415,
      code: 'unsupported_type',
      send: () => upload(bob, `h-type-${Date.now()}`, 'MZ not a document', 'program.exe', 'application/octet-stream'),
    },
    {
      name: 'broken encoding',
      status: 422,
      code: 'invalid_utf8',
      send: () => upload(bob, `h-enc-${Date.now()}`, Buffer.from([0x23, 0x20, 0x48, 0x69, 0x0a, 0xff, 0xfe, 0xc3, 0x28, 0x0a]), 'enc.md'),
    },
  ];

  for (const c of cases) {
    it(`${c.name}: ${c.status} ${c.code}`, async () => {
      const r = await c.send();
      expect({ status: r.status, code: r.json?.code }).toEqual({ status: c.status, code: c.code });
    });
  }

  it('creates no job for any refused file, and the stack still accepts a good file afterwards', async () => {
    const doc = fresh('after');
    const id = await submit(bob, `after-${Date.now()}`, doc.source);
    expect((await waitTerminal(bob, id, FINISH_DEADLINE_MS)).state).toBe('succeeded');
    expect(await output(bob, id)).toBe(expectedOutput(doc));
    // Bob's only job is the good one.
    expect(sql(`select count(*) from jobs j join accounts a on a.id = j.account_id where a.email like 'bob-%'`)).toBe('2');
  });
});

describe('after everything', () => {
  it('no job is left outside a terminal state and the liveness endpoints answer', async () => {
    await sleep(1000);
    expect(sql("select count(*) from jobs where state not in ('succeeded','failed','cancelled','expired')")).toBe('0');
    expect((await raw('/healthz/live')).status).toBe(200);
  });
});
