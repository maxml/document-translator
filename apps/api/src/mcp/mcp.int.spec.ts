import { randomUUID } from 'node:crypto';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startJobsFixture, type Account, type JobsFixture } from '../jobs/test-helpers';

// The MCP door started as it ships (Fastify adapter, the real guard, a real database), driven by the official client
// library over HTTP. The engine side is the fake intake of the jobs tests: it stores real rows and real files.

const MARKDOWN = '# Title\n\nA short document.\n';
// The translated text is Cyrillic, written from code points: public sources carry no non-Latin text.
const TITLE = String.fromCodePoint(0x43d, 0x430, 0x437, 0x432, 0x430);
const TRANSLATED = `# ${TITLE}\n\nDocument.\n`;

interface ToolReply {
  isError?: boolean;
  content: Array<{ type: string; text: string }>;
}

describe('the MCP door, over HTTP, with the official client', () => {
  let s: JobsFixture;
  let alice!: Account;
  let bob!: Account;
  let aliceToken!: string;
  let bobToken!: string;
  const clients: Client[] = [];

  beforeAll(async () => {
    s = await startJobsFixture();
    alice = await s.register();
    bob = await s.register();
    aliceToken = (await s.auth.createToken(alice.accountId, { name: 'editor' })).token;
    bobToken = (await s.auth.createToken(bob.accountId, { name: 'editor' })).token;
  });
  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close().catch(() => undefined)));
    await s.stop();
  });

  async function connect(token: string): Promise<Client> {
    const client = new Client({ name: 'test-editor', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${s.baseUrl}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }),
    );
    clients.push(client);
    return client;
  }

  async function call(client: Client, name: string, args: Record<string, unknown>): Promise<ToolReply> {
    return (await client.callTool({ name, arguments: args })) as unknown as ToolReply;
  }

  const data = (reply: ToolReply): any => JSON.parse(reply.content[0]!.text);

  test('exactly three tools are listed, and the start tool takes the languages and the text', async () => {
    const client = await connect(aliceToken);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(['get_translation', 'list_translations', 'translate_document']);
    const start = tools.find((tool) => tool.name === 'translate_document')!;
    expect(Object.keys((start.inputSchema as any).properties).sort()).toEqual(['file_name', 'request_id', 'source_language', 'target_language', 'text']);
    expect((start.inputSchema as any).required).toEqual(['target_language']);
  });

  test('start, status and result: the start returns a job id at once and the result arrives as text', async () => {
    const client = await connect(aliceToken);
    const started = await call(client, 'translate_document', { target_language: 'uk', text: MARKDOWN, file_name: 'notes.md' });
    expect(started.isError).toBeUndefined();
    const { job_id: jobId, state } = data(started);
    expect(state).toBe('queued');
    // The same intake call as the REST door: the account is the token's, the languages and the file are the arguments.
    const stored = s.intake.requests.at(-1)!;
    expect(stored.account).toBe(alice.accountId);
    expect(stored.request).toMatchObject({ targetLanguage: 'uk', declaredName: 'notes.md' });
    expect(s.intake.uploads.at(-1)!.bytes.toString('utf8')).toBe(MARKDOWN);

    const pending = data(await call(client, 'get_translation', { job_id: jobId }));
    expect(pending.id).toBe(jobId);
    expect(pending.state).not.toBe('succeeded');
    expect(pending.result).toBeUndefined();

    await s.intake.finish(jobId, Buffer.from(TRANSLATED, 'utf8'), 'translated-uk.md');
    const done = await call(client, 'get_translation', { job_id: jobId });
    expect(data(done)).toMatchObject({ id: jobId, state: 'succeeded', result: 'inline' });
    expect(done.content[1]!.text).toBe(TRANSLATED);

    const listed = data(await call(client, 'list_translations', {}));
    expect(listed.translations[0]).toMatchObject({ job_id: jobId, state: 'succeeded', target_language: 'uk' });
  });

  test('a file on disk travels by one command with the same token, a binary result by a download command', async () => {
    const client = await connect(aliceToken);
    const before = s.intake.calls.submit;
    const start = data(await call(client, 'translate_document', { target_language: 'de', source_language: 'en' }));
    expect(start.state).toBe('upload_required');
    expect(s.intake.calls.submit).toBe(before);
    expect(start.command).toContain('$DOCUMENT_TRANSLATOR_TOKEN');
    expect(start.command).toContain(`${s.baseUrl}/jobs?targetLanguage=de&sourceLanguage=en`);
    const key = /Idempotency-Key: ([0-9a-f-]{36})/.exec(start.command)![1]!;

    // What the command sends: a multipart POST with the bearer token. The bytes are a binary PDF-like file.
    const pdf = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x00, 0xff, 0xfe, 0x80]);
    const form = new FormData();
    form.append('file', new Blob([pdf], { type: 'application/pdf' }), 'paper.pdf');
    const sent = await s.http('POST', '/jobs?targetLanguage=de&sourceLanguage=en', {
      headers: { authorization: `Bearer ${aliceToken}`, 'idempotency-key': key },
      body: form,
    });
    expect(sent.status).toBe(202);
    expect(s.intake.uploads.at(-1)).toMatchObject({ accountId: alice.accountId, name: 'paper.pdf' });
    expect(s.intake.uploads.at(-1)!.bytes.equals(pdf)).toBe(true);

    const jobId = sent.json.id as string;
    const result = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0xfe, 0x80, 0x81]);
    await s.intake.finish(jobId, result, 'translated-de.pdf', 'application/pdf');
    // The run kept three strings in the source language and stored the list with the output.
    await s.intake.keepStrings(jobId, { items: [{ text: 'Workers take 10 minutes per job on average.', truncated: false }], omitted: 2 });
    const done = await call(client, 'get_translation', { job_id: jobId });
    expect(done.content).toHaveLength(1);
    const view = data(done);
    expect(view).toMatchObject({ state: 'succeeded', result: 'download', content_type: 'application/pdf', low_confidence_count: 3 });
    // The answer names the kept string, read from the stored rows, and says how many more there are.
    expect(view.kept_in_source_language).toContain('"Workers take 10 minutes per job on average." and 2 more.');
    expect(view).not.toHaveProperty('kept_strings');
    expect(view.command).toContain(`${s.baseUrl}/jobs/${jobId}/output`);
    // The download the command makes returns the exact bytes.
    const downloaded = await s.http('GET', `/jobs/${jobId}/output`, { headers: { authorization: `Bearer ${aliceToken}` } });
    expect(downloaded.status).toBe(200);
    expect(downloaded.bytes.equals(result)).toBe(true);
  });

  test('a text result over the output limit is a download command, not a truncated text', async () => {
    const client = await connect(aliceToken);
    const jobId = data(await call(client, 'translate_document', { target_language: 'uk', text: MARKDOWN })).job_id as string;
    await s.intake.finish(jobId, Buffer.from('x'.repeat(5000)), 'translated-uk.md');
    const saved = process.env.MCP_INLINE_RESULT_BYTES;
    process.env.MCP_INLINE_RESULT_BYTES = '1000';
    try {
      const big = await call(client, 'get_translation', { job_id: jobId });
      expect(big.content).toHaveLength(1);
      expect(data(big)).toMatchObject({ result: 'download', filename: 'translated-uk.md' });
      expect(big.content[0]!.text.length).toBeLessThan(2000);
    } finally {
      if (saved === undefined) delete process.env.MCP_INLINE_RESULT_BYTES; else process.env.MCP_INLINE_RESULT_BYTES = saved;
    }
  });

  test('refusals carry the code and message REST gives, and create nothing', async () => {
    const client = await connect(aliceToken);
    const carol = await s.register();
    const carolToken = (await s.auth.createToken(carol.accountId, { name: 'editor' })).token;
    const carolClient = await connect(carolToken);
    for (let i = 0; i < 2; i += 1) {
      expect((await call(carolClient, 'translate_document', { target_language: 'uk', text: MARKDOWN, request_id: `run-${i}` })).isError).toBeUndefined();
    }
    const refused = await call(carolClient, 'translate_document', { target_language: 'uk', text: MARKDOWN, request_id: 'run-2' });
    const rest = await s.submit(carol.cookie, { name: 'a.md', content: MARKDOWN });
    expect(refused.isError).toBe(true);
    expect(rest.status).toBe(429);
    expect(data(refused)).toMatchObject({
      code: 'translations_at_once_limit',
      status: 429,
      message: rest.json.message,
      next_step: rest.json.next_step,
      detail: rest.json.detail,
    });
    const { rows } = await s.fixture.admin.query('SELECT count(*)::int AS n FROM jobs WHERE account_id = $1', [carol.accountId]);
    expect(rows[0].n).toBe(2);
    expect(data(await call(carolClient, 'list_translations', {})).translations).toHaveLength(2);
    // A malformed id is the same answer as a missing one.
    const missing = await call(client, 'get_translation', { job_id: 'nope' });
    expect(data(missing)).toMatchObject({ code: 'job_not_found', status: 404 });
  });

  test('another account cannot read, list or learn of a job: the answer is the same as for a missing job', async () => {
    const aliceClient = await connect(aliceToken);
    const bobClient = await connect(bobToken);
    const jobId = data(await call(aliceClient, 'translate_document', { target_language: 'uk', text: MARKDOWN, request_id: 'isolation' })).job_id as string;
    await s.intake.finish(jobId, Buffer.from(TRANSLATED), 'translated-uk.md');

    const foreign = await call(bobClient, 'get_translation', { job_id: jobId });
    const absent = await call(bobClient, 'get_translation', { job_id: randomUUID() });
    expect(foreign.isError).toBe(true);
    const { correlation_id: _a, ...foreignBody } = data(foreign);
    const { correlation_id: _b, ...absentBody } = data(absent);
    expect(foreignBody).toEqual(absentBody);
    expect(foreignBody.code).toBe('job_not_found');
    expect(foreign.content.map((c) => c.text).join('')).not.toContain(TITLE);
    // REST gives bob the same refusal for the same token.
    const rest = await s.http('GET', `/jobs/${jobId}`, { headers: { authorization: `Bearer ${bobToken}` } });
    expect(rest.status).toBe(404);
    expect(rest.json.code).toBe('job_not_found');
    const output = await s.http('GET', `/jobs/${jobId}/output`, { headers: { authorization: `Bearer ${bobToken}` } });
    expect(output.status).toBe(404);

    const bobs = data(await call(bobClient, 'list_translations', { limit: 50 })).translations as Array<{ job_id: string }>;
    expect(bobs.map((job) => job.job_id)).not.toContain(jobId);
    const alices = data(await call(aliceClient, 'list_translations', { limit: 50 })).translations as Array<{ job_id: string }>;
    expect(alices.map((job) => job.job_id)).toContain(jobId);
  });

  test('concurrent calls with two tokens never cross accounts', async () => {
    const aliceClient = await connect(aliceToken);
    const bobClient = await connect(bobToken);
    const mineA = (await s.http('GET', '/jobs/' + randomUUID(), { cookie: alice.cookie })).status; // warm-up, 404
    expect(mineA).toBe(404);
    const calls = Array.from({ length: 50 }, (_, i) => {
      const client = i % 2 === 0 ? aliceClient : bobClient;
      return call(client, 'list_translations', { limit: 50 }).then((reply) => ({ who: i % 2 === 0 ? alice.accountId : bob.accountId, reply }));
    });
    const results = await Promise.all(calls);
    const owned = async (accountId: string) =>
      new Set((await s.fixture.admin.query('SELECT id FROM jobs WHERE account_id = $1', [accountId])).rows.map((row: { id: string }) => row.id));
    const ownedBy = { [alice.accountId]: await owned(alice.accountId), [bob.accountId]: await owned(bob.accountId) };
    for (const { who, reply } of results) {
      for (const job of data(reply).translations as Array<{ job_id: string }>) expect(ownedBy[who]!.has(job.job_id)).toBe(true);
    }
  });

  describe('credentials', () => {
    const rpc = (headers: Record<string, string>, method = 'tools/list', id: number | string = 7) =>
      fetch(`${s.baseUrl}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
        body: JSON.stringify({ jsonrpc: '2.0', id, method }),
      });

    // A response of the endpoint is a JSON body or one event of a stream; both are decoded and matched to the request id.
    async function decoded(res: Response): Promise<any> {
      const text = await res.text();
      const body = res.headers.get('content-type')?.includes('text/event-stream')
        ? text.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim())[0]!
        : text;
      return JSON.parse(body);
    }

    test('no token, an unknown token, a revoked token and a blocked account get 401 or 403 with the bearer challenge for 401', async () => {
      const none = await rpc({});
      expect(none.status).toBe(401);
      expect(none.headers.get('www-authenticate')).toBe('Bearer');
      const unknown = await rpc({ authorization: 'Bearer dtp_' + 'A'.repeat(43) });
      expect(unknown.status).toBe(401);
      expect(unknown.headers.get('www-authenticate')).toBe('Bearer');
      const wrongScheme = await rpc({ authorization: 'Basic abc' });
      expect(wrongScheme.status).toBe(401);

      const revoked = await s.auth.createToken(alice.accountId, { name: 'short' });
      expect((await rpc({ authorization: `Bearer ${revoked.token}` })).status).toBe(200);
      await s.auth.revokeToken(alice.accountId, revoked.id);
      const afterRevoke = await rpc({ authorization: `Bearer ${revoked.token}` });
      expect(afterRevoke.status).toBe(401);
      expect(afterRevoke.headers.get('www-authenticate')).toBe('Bearer');

      const dave = await s.register();
      const daveToken = (await s.auth.createToken(dave.accountId, { name: 'editor' })).token;
      expect((await rpc({ authorization: `Bearer ${daveToken}` })).status).toBe(200);
      await s.fixture.admin.query('UPDATE accounts SET blocked_at = now() WHERE id = $1', [dave.accountId]);
      const blocked = await rpc({ authorization: `Bearer ${daveToken}` });
      expect(blocked.status).toBe(403);
      expect((await blocked.json()).code).toBe('account_blocked');
      // The same token is refused on the REST routes as well.
      expect((await s.http('GET', '/jobs/' + randomUUID(), { headers: { authorization: `Bearer ${daveToken}` } })).status).toBe(403);
    });

    test('an expired token is refused', async () => {
      const short = await s.auth.createToken(bob.accountId, { name: 'short' });
      await s.fixture.admin.query("UPDATE access_tokens SET expires_at = now() - interval '1 second' WHERE id = $1", [short.id]);
      expect((await rpc({ authorization: `Bearer ${short.token}` })).status).toBe(401);
    });

    test('a hostile Origin gets 403 even with a valid token, and a request without one passes', async () => {
      const hostile = await rpc({ authorization: `Bearer ${aliceToken}`, origin: 'https://evil.example' });
      expect(hostile.status).toBe(403);
      expect((await rpc({ authorization: `Bearer ${aliceToken}`, origin: 'http://localhost:5173' })).status).toBe(200);
    });

    test('responses are decoded, ids match, and an unknown method answers -32601', async () => {
      const headers = { authorization: `Bearer ${aliceToken}` };
      const list = await decoded(await rpc(headers, 'tools/list', 41));
      expect(list.id).toBe(41);
      expect(list.result.tools).toHaveLength(3);
      const unknown = await decoded(await rpc(headers, 'no/such/method', 'abc'));
      expect(unknown.id).toBe('abc');
      expect(unknown.error.code).toBe(-32601);
    });
  });

  describe('personal access tokens', () => {
    const post = (path: string, init: { cookie?: string; token?: string; body?: unknown }) =>
      s.http('POST', path, {
        ...(init.cookie !== undefined ? { cookie: init.cookie } : {}),
        headers: { 'content-type': 'application/json', ...(init.token !== undefined ? { authorization: `Bearer ${init.token}` } : {}) },
        body: JSON.stringify(init.body ?? {}),
      });

    test('a session creates a token that is shown once, stored as a hash, and works on both doors', async () => {
      const erin = await s.register();
      const created = await post('/tokens', { cookie: erin.cookie, body: { name: 'cursor on laptop' } });
      expect(created.status).toBe(201);
      const token = created.json.token as string;
      expect(token).toMatch(/^dtp_[A-Za-z0-9_-]{43}$/);
      const row = (await s.fixture.admin.query('SELECT token_hash, prefix, name FROM access_tokens WHERE id = $1', [created.json.id])).rows[0];
      expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(row)).not.toContain(token);
      expect(row.prefix).toBe(token.slice(0, 8));

      const list = await s.http('GET', '/tokens', { cookie: erin.cookie });
      expect(list.json.tokens).toHaveLength(1);
      expect(list.text).not.toContain(token);
      const client = await connect(token);
      expect((await client.listTools()).tools).toHaveLength(3);
      const me = await s.http('GET', '/auth/me', { headers: { authorization: `Bearer ${token}` } });
      expect(me.json.accountId).toBe(erin.accountId);

      const revoked = await s.http('DELETE', `/tokens/${created.json.id}`, { cookie: erin.cookie });
      expect(revoked.status).toBe(204);
      expect((await s.http('GET', '/auth/me', { headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
    });

    test('a token cannot create, list or revoke tokens, and a session of another account cannot revoke them', async () => {
      expect((await post('/tokens', { token: aliceToken, body: { name: 'child' } })).status).toBe(401);
      expect((await s.http('GET', '/tokens', { headers: { authorization: `Bearer ${aliceToken}` } })).status).toBe(401);
      expect((await post('/tokens', { body: { name: 'x' } })).status).toBe(401);
      expect((await post('/tokens', { cookie: alice.cookie, body: { name: '' } })).status).toBe(400);
      const mine = await post('/tokens', { cookie: alice.cookie, body: { name: 'mine' } });
      await s.http('DELETE', `/tokens/${mine.json.id}`, { cookie: bob.cookie });
      expect((await s.http('GET', '/auth/me', { headers: { authorization: `Bearer ${mine.json.token}` } })).status).toBe(200);
    });
  });
});
