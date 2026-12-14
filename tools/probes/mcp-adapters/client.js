'use strict';
// One client for every adapter. It prints one line per case and nothing that differs between adapters (no port, no
// timing, no session id), so the three output files can be compared byte for byte.
//   node client.js <port>
const { Client, StreamableHTTPClientTransport } = require('@modelcontextprotocol/client');

const port = Number(process.argv[2]);
const url = `http://127.0.0.1:${port}/mcp`;
const out = (line) => process.stdout.write(`${line}\n`);

const INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'probe-raw', version: '1.0.0' } },
};

async function raw(label, headers, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify(body),
  });
  await response.text();
  const challenge = response.headers.get('www-authenticate');
  out(`${label}: status ${response.status}${challenge ? `, challenge ${challenge}` : ''}`);
  return response;
}

async function connect(token) {
  const client = new Client({ name: 'probe-client', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return client;
}

async function main() {
  await raw('no token', {}, INITIALIZE);
  await raw('wrong token', { authorization: 'Bearer tok-nobody' }, INITIALIZE);
  await raw('blocked account token', { authorization: 'Bearer tok-carol' }, INITIALIZE);
  await raw('foreign origin with a valid token', { authorization: 'Bearer tok-alice', origin: 'https://evil.example' }, INITIALIZE);

  const alice = await connect('tok-alice');
  out(`initialize with a valid token: server ${alice.getServerVersion()?.name} ${alice.getServerVersion()?.version}`);
  const { tools } = await alice.listTools();
  out(`tools listed: ${tools.map((tool) => tool.name).join(',')}`);
  const reply = await alice.callTool({ name: 'whoami', arguments: { word: 'one' } });
  out(`tool call, first account: ${reply.content[0].text}`);

  const bob = await connect('tok-bob');
  const second = await bob.callTool({ name: 'whoami', arguments: { word: 'two' } });
  out(`tool call, second account: ${second.content[0].text}`);

  // An unknown method on a valid session: the JSON-RPC error code and the HTTP status.
  const transportUnknown = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer tok-alice' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'no/such/method', params: {} }),
  });
  const text = await transportUnknown.text();
  const code = /"code"\s*:\s*(-?\d+)/.exec(text);
  out(`unknown method: status ${transportUnknown.status}, json-rpc error code ${code ? code[1] : 'none'}`);

  await alice.close();
  await bob.close();
}

main().catch((error) => {
  out(`client failed: ${error.message}`);
  process.exit(1);
});
