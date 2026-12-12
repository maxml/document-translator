import { setupTranslateEnv, teardownTranslateEnv, submitJob, runJob } from '../test/env';
import type { TranslateEnv } from '../test/env';

let env: TranslateEnv;
let answers: Record<string, string> = {};
beforeAll(async () => {
  env = await setupTranslateEnv();
  env.stub.on('POST /translate', (request: any) => {
    const q = String(request.body.q);
    return { status: 200, json: { translatedText: answers[q.trim()] ?? q } };
  });
});
beforeEach(() => { answers = {}; });
afterAll(async () => { await teardownTranslateEnv(env); });

const jobOf = async (id: string) =>
  (await env.admin.query('SELECT state, low_confidence, low_confidence_count FROM jobs WHERE id=$1', [id])).rows[0];
const memoRows = async (): Promise<number> => (await env.admin.query('SELECT count(*)::int AS n FROM translation_memo')).rows[0].n;

describe('the whole document is judged when its result is settled', () => {
  it('a document that is a single name is right as it came back', async () => {
    const id = await submitJob(env, '# Quillon\n');
    await runJob(env);
    expect(await jobOf(id)).toEqual({ state: 'succeeded', low_confidence: false, low_confidence_count: 0 });
  });

  it('terms that are the same in a near language raise no alarm in a translated document', async () => {
    const first = 'The motor stops when the battery is empty.';
    const second = 'Charge it at home before the first ride.';
    answers = { [first]: 'Der Motor stoppt, wenn die Batterie leer ist.', [second]: 'Laden Sie es vor der ersten Fahrt zu Hause auf.' };
    const id = await submitJob(env, `# Motor\n\n${first}\n\n# System\n\n${second}\n`, { target_language: 'de' });
    await runJob(env);
    expect(await jobOf(id)).toEqual({ state: 'succeeded', low_confidence: false, low_confidence_count: 0 });
  });

  it('the short answers of an unchanged document leave the memo, so the next job asks the engine again', async () => {
    const before = await memoRows();
    const source = '# Riding tips\n\n- Hold tight\n- Look ahead\n';
    const id = await submitJob(env, source);
    await runJob(env);
    expect(await jobOf(id)).toEqual({ state: 'succeeded', low_confidence: true, low_confidence_count: 3 });
    expect(await memoRows()).toBe(before);
    const event = (await env.admin.query("SELECT payload FROM job_events WHERE job_id=$1 AND kind='output_stored'", [id])).rows[0].payload;
    expect(event.flagged.map((block: { reason: string }) => block.reason)).toEqual(Array(3).fill('document_unchanged'));
  });
});
