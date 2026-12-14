import { randomUUID } from 'node:crypto';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startJobsFixture, type JobsFixture } from '../jobs/test-helpers';

// DECISIONS.md and DT-043: a blocked account is refused on its very next request. The API builds its auth with no
// blockCheckIntervalMs of its own (apps/api/src/index.ts), so the default of the auth package is what ships. This
// fixture builds the auth the same way: no interval is passed, nothing is overridden.
describe('a blocked account is refused on its next request with the interval the API ships', () => {
  let s: JobsFixture;

  beforeAll(async () => {
    s = await startJobsFixture();
  });
  afterAll(async () => {
    await s?.stop();
  });

  const block = (accountId: string) => s.fixture.admin.query('UPDATE accounts SET blocked_at = now() WHERE id = $1', [accountId]);

  test('REST: a session that was served once is refused with 403 account_blocked on the next request', async () => {
    const account = await s.register();
    const status = () => s.http('GET', `/jobs/${randomUUID()}`, { cookie: account.cookie });
    // Served: the account is known and not blocked (the job does not exist, so 404 is the served answer).
    expect((await status()).status).toBe(404);
    await block(account.accountId);
    const refused = await status();
    expect([refused.status, refused.json?.code]).toEqual([403, 'account_blocked']);
  });

  test('MCP: a token that was served once is refused with 403 account_blocked on the next request', async () => {
    const account = await s.register();
    const { token } = await s.auth.createToken(account.accountId, { name: 'editor' });
    const post = () =>
      fetch(`${s.baseUrl}/mcp`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
    const client = new Client({ name: 'test-editor', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${s.baseUrl}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    expect((await client.listTools()).tools.length).toBeGreaterThan(0);
    await client.close();
    expect((await post()).status).not.toBe(403);
    await block(account.accountId);
    const refused = await post();
    expect(refused.status).toBe(403);
    expect((await refused.json()).code).toBe('account_blocked');
  });
});
