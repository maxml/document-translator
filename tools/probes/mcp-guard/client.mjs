// Drives the guarded MCP endpoint with the official client library, once per protocol era the library can negotiate.
// Prints eight rows per era. Usage: node client.mjs <state file>
import { readFileSync } from 'node:fs';
import { Client, StreamableHTTPClientTransport, SUPPORTED_PROTOCOL_VERSIONS, LATEST_PROTOCOL_VERSION, DEFAULT_NEGOTIATED_PROTOCOL_VERSION } from '@modelcontextprotocol/client';

const state = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const url = `http://127.0.0.1:${state.port}/mcp`;
const MODERN = '2026-07-28'; // FIRST_MODERN_PROTOCOL_VERSION in the client library; not exported, read from its source
const eras = [...SUPPORTED_PROTOCOL_VERSIONS, MODERN];
const toolNames = ['get_translation', 'list_translations', 'translate_document'];
let failures = 0;

console.log(`client library: @modelcontextprotocol/client ${JSON.parse(readFileSync(new URL('./node_modules/@modelcontextprotocol/client/package.json', import.meta.url), 'utf8')).version}`);
console.log(`library exports SUPPORTED_PROTOCOL_VERSIONS: ${SUPPORTED_PROTOCOL_VERSIONS.join(' ')}`);
console.log(`library LATEST_PROTOCOL_VERSION: ${LATEST_PROTOCOL_VERSION}; DEFAULT_NEGOTIATED_PROTOCOL_VERSION: ${DEFAULT_NEGOTIATED_PROTOCOL_VERSION}`);
console.log(`library modern era (server/discover) starts at: ${MODERN}`);

function row(era, n, name, expected, got) {
  const ok = expected === got;
  if (!ok) failures += 1;
  console.log(`era ${era} row ${n} ${name}: expected ${expected}, got ${got} ${ok ? 'ok' : 'MISMATCH'}`);
}

const rpc = async (era, headers, body) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': era, ...headers },
    body: JSON.stringify(body),
  });
  return res;
};
const decode = async (res) => {
  const text = await res.text();
  const data = res.headers.get('content-type')?.includes('text/event-stream')
    ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim())[0]
    : text;
  return JSON.parse(data);
};
const init = (era) => ({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: era, capabilities: {}, clientInfo: { name: 'probe', version: '1.0.0' } } });
const bearer = (t) => ({ authorization: `Bearer ${t}` });

async function official(era, token) {
  // A legacy era is offered through the initialize handshake; the modern era is pinned, which makes connect() send
  // server/discover and fail loudly when the server does not offer exactly that revision.
  const options = era === MODERN
    ? { supportedProtocolVersions: [MODERN], versionNegotiation: { mode: { pin: MODERN } } }
    : { supportedProtocolVersions: [era] };
  const client = new Client({ name: 'probe', version: '1.0.0' }, options);
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: bearer(token) } }));
  return client;
}

for (const era of eras) {
  console.log(`--- era ${era}${era === MODERN ? ' (modern, server/discover)' : ' (legacy, initialize)'}`);
  const none = await rpc(era, {}, init(era));
  row(era, 1, 'no token', '401 challenge=Bearer', `${none.status} challenge=${none.headers.get('www-authenticate')}`);
  const unknown = await rpc(era, bearer('dtp_' + 'A'.repeat(43)), init(era));
  row(era, 2, 'unknown token', '401 challenge=Bearer', `${unknown.status} challenge=${unknown.headers.get('www-authenticate')}`);
  const blocked = await rpc(era, bearer(state.tokens.carol), init(era));
  row(era, 3, 'blocked account token', '403 account_blocked', `${blocked.status} ${(await blocked.json()).code}`);
  const hostile = await rpc(era, { ...bearer(state.tokens.alice), origin: 'https://evil.example' }, init(era));
  row(era, 4, 'hostile origin, valid token', '403', String(hostile.status));

  let alice = null;
  try {
    alice = await official(era, state.tokens.alice);
    row(era, 5, 'official client initialize, valid token', `negotiated ${era}`, `negotiated ${alice.getNegotiatedProtocolVersion?.() ?? alice.transport?.protocolVersion ?? 'unknown'}`);
  } catch (error) {
    row(era, 5, 'official client initialize, valid token', `negotiated ${era}`, `refused: ${String(error?.message ?? error).slice(0, 90).replace(/\s+/g, ' ')}`);
  }
  if (alice === null) {
    for (const [n, name] of [[6, 'official client lists tools'], [7, 'tool call result decoded, matched by id'], [8, 'second account gets its own identity']]) {
      row(era, n, name, 'ok', 'not reached (no session)');
    }
    continue;
  }
  const listed = (await alice.listTools()).tools.map((t) => t.name).sort();
  row(era, 6, 'official client lists tools', toolNames.join(','), listed.join(','));
  // The modern era also names the method and the tool in headers that must agree with the body.
  const modernHeaders = era === MODERN ? { 'mcp-method': 'tools/call', 'mcp-name': 'list_translations' } : {};
  const raw = await rpc(era, { ...bearer(state.tokens.alice), ...modernHeaders }, { jsonrpc: '2.0', id: 7007, method: 'tools/call', params: { name: 'list_translations', arguments: {}, ...(era === MODERN ? { _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientCapabilities': {} } } : {}) } });
  const message = await decode(raw);
  const identity = message.result ? JSON.parse(message.result.content[0].text).account : `error ${message.error?.code}`;
  row(era, 7, 'tool call result decoded, matched by id', 'id 7007 account acct-alice', `id ${message.id} account ${identity}`);
  let second = 'not reached';
  try {
    const bob = await official(era, state.tokens.bob);
    const reply = await bob.callTool({ name: 'list_translations', arguments: {} });
    second = JSON.parse(reply.content[0].text).account;
    await bob.close();
  } catch (error) {
    second = `refused: ${String(error?.message ?? error).slice(0, 60)}`;
  }
  row(era, 8, 'second account gets its own identity', 'acct-bob', second);
  await alice.close().catch(() => undefined);
}

console.log(`rows differing from their expectation: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
