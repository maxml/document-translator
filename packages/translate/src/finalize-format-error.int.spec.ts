import { setupTranslateEnv, teardownTranslateEnv, submitJob, drain, itemRows } from '../test/env';
import type { TranslateEnv } from '../test/env';

// The writer is replaced by one that refuses the way the format layer does when the final text changed protected content.
jest.mock('@document-translator/formats', () => {
  const actual = jest.requireActual('@document-translator/formats');
  return { ...actual, writeDocument: jest.fn(() => { throw new actual.FormatError('invalid_format_document'); }) };
});

let env: TranslateEnv;
beforeAll(async () => {
  env = await setupTranslateEnv();
});
afterAll(async () => {
  await teardownTranslateEnv(env);
});

describe('finalize when the format layer refuses the final document', () => {
  it('fails the job once with the format layer code, retries nothing and stores no output', async () => {
    const jobId = await submitJob(env, 'Format refusal paragraph.\n');
    await drain(env, 'prepare');
    await drain(env, 'unit');
    const put = jest.spyOn(env.resultStore, 'put');
    await drain(env, 'finalize');
    const job = (await env.admin.query('SELECT state, error_code FROM jobs WHERE id=$1', [jobId])).rows[0];
    expect(job).toEqual({ state: 'failed', error_code: 'invalid_format_document' });
    expect(put).not.toHaveBeenCalled();
    expect((await env.admin.query('SELECT output_key FROM documents WHERE job_id=$1', [jobId])).rows[0].output_key).toBeNull();
    expect((await itemRows(env, 'finalize', jobId)).map((i) => i.state)).toEqual(['completed']);
  });
});
