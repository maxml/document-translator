// C-2. Goes to packages/translate/src/unchanged-answer.int.spec.ts
// What the user is told when the engine hands the source text back. Real check, queue, database and finalize; only the
// engine is a stub. Property at finalize: a block whose written text equals its source text and that holds words is never
// silently counted as translated, so a document that came back wholly unchanged cannot succeed with count 0.
import { setupTranslateEnv, teardownTranslateEnv, submitJob, runJob, outputOf } from '../test/env';
import type { TranslateEnv } from '../test/env';

let env: TranslateEnv;
beforeAll(async () => {
  env = await setupTranslateEnv();
  env.stub.on('POST /translate', (request: any) => ({ status: 200, json: { translatedText: String(request.body.q) } }));
});
afterAll(async () => { await teardownTranslateEnv(env); });

const jobOf = async (id: string): Promise<{ state: string; low_confidence: boolean; low_confidence_count: number }> =>
  (await env.admin.query('SELECT state, low_confidence, low_confidence_count FROM jobs WHERE id=$1', [id])).rows[0];

describe('an engine that returns the source text unchanged', () => {
  it('control: full sentences are refused, kept as source and counted', async () => {
    const id = await submitJob(env, 'The queue holds every job until a worker is free.\n\nEach run started from an empty queue and a cold cache.\n');
    await runJob(env);
    expect(await jobOf(id)).toEqual({ state: 'succeeded', low_confidence: true, low_confidence_count: 2 });
  });

  it('a document of short headings and list items that came back unchanged is reported', async () => {
    const source = '# Safety notes\n\n- Charge battery\n- Check brakes\n- Wear helmet\n\n## Riding modes\n\n- Low power\n- Full power\n';
    const id = await submitJob(env, source);
    await runJob(env);
    const job = await jobOf(id);
    expect(await outputOf(env, id)).toBe(source); // not one word was translated
    expect(job.low_confidence_count).toBeGreaterThan(0);
    expect(job.low_confidence).toBe(true);
  });
});
