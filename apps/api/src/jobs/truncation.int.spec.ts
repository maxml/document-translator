import { randomUUID } from 'node:crypto';
import { startRealFixture, type RealFixture } from './test/real-fixture';

// The server caps the multipart file at UPLOAD_MAX_BYTES and marks the file stream as truncated. The cap here is
// 1024 bytes; the account's own text limit is far above it, so only the truncation signal can stop the request.
describe('a file the parser cut at its cap is never released as a document', () => {
  let s: RealFixture;
  let saved: string | undefined;

  beforeAll(async () => {
    saved = process.env.UPLOAD_MAX_BYTES;
    process.env.UPLOAD_MAX_BYTES = '1024';
    s = await startRealFixture({ env: { UPLOAD_MAX_BYTES: '1024' } });
  });
  afterAll(async () => {
    await s?.stop();
    if (saved === undefined) delete process.env.UPLOAD_MAX_BYTES;
    else process.env.UPLOAD_MAX_BYTES = saved;
  });

  /** One chunked multipart create: the body is a stream, so there is no Content-Length to refuse it early. */
  async function chunked(content: string, key: string) {
    const form = new FormData();
    form.append('file', new Blob([content], { type: 'text/markdown' }), 'README.md');
    const encoded = new Response(form);
    const response = await fetch(`${s.base}/jobs?targetLanguage=uk&sourceLanguage=en`, {
      method: 'POST',
      headers: {
        cookie: `dt_user_session=${s.cookie}`,
        'idempotency-key': key,
        'content-type': encoded.headers.get('content-type')!,
      },
      body: encoded.body,
      duplex: 'half',
    } as RequestInit);
    const text = await response.text();
    return { status: response.status, json: text ? JSON.parse(text) : undefined };
  }

  test('1025 bytes with a cap of 1024 and no Content-Length: 413, and no file, job, document or queue item', async () => {
    const content = '# A\n' + 'x'.repeat(1021);
    expect(Buffer.byteLength(content)).toBe(1025);
    const before = { counts: await s.counts(), files: await s.storedFiles() };
    const res = await chunked(content, randomUUID());
    expect([res.status, res.json.code]).toEqual([413, 'upload_too_large']);
    expect(await s.counts()).toEqual(before.counts);
    expect(await s.storedFiles()).toEqual(before.files);
    expect(before.counts).toEqual({ jobs: 0, uploads: 0, documents: 0, queue: 0 });
  });

  test('exactly 1024 bytes, the same way, is accepted: the cap is not off by one', async () => {
    const content = '# A\n' + 'x'.repeat(1020);
    expect(Buffer.byteLength(content)).toBe(1024);
    const res = await chunked(content, randomUUID());
    expect(res.status).toBe(202);
    expect((await s.counts()).jobs).toBe(1);
  });
});
