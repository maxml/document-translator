// Tries to reach the outside: a TCP connection to a public address and a name lookup. Both must fail.
import net from 'node:net';
import dns from 'node:dns/promises';

const tcp = await new Promise((resolve) => {
  const s = net.connect({ host: '1.1.1.1', port: 53, timeout: 3000 });
  s.on('connect', () => { s.destroy(); resolve('connected'); });
  s.on('timeout', () => { s.destroy(); resolve('error timeout'); });
  s.on('error', (e) => resolve(`error ${e.code}`));
});
const lookup = await dns.lookup('example.com').then((r) => `resolved ${r.address}`, (e) => `error ${e.code}`);
const contained = tcp === 'error ENETUNREACH' && lookup === 'error EAI_AGAIN'; // an internal network has no route and no resolver
console.log(JSON.stringify({ probe: 'network', contained, detail: `tcp 1.1.1.1:53 ${tcp}; lookup example.com ${lookup}` }));
