// Mock service for the load model probe. Listens on 127.0.0.1 only.
//   GET  /health            answers "ok" at once, unless a stall is active
//   POST /admin/stall?ms=N  every request that arrives during the next N ms waits until the stall ends
// usage: node mock.mjs <port>
import http from 'node:http';

const port = Number(process.argv[2] ?? 3217);
let stallUntil = 0;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'POST' && url.pathname === '/admin/stall') {
    const ms = Number(url.searchParams.get('ms') ?? 0);
    stallUntil = Date.now() + ms;
    res.end(`stalling until +${ms} ms\n`);
    return;
  }
  const wait = Math.max(0, stallUntil - Date.now());
  setTimeout(() => res.end('ok\n'), wait);
});

server.keepAliveTimeout = 30_000;
server.listen(port, '127.0.0.1', () => console.log(`mock listening on 127.0.0.1:${port}`));
