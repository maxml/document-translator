// Talks to the supervisor of the service it runs in. usage: node client.mjs '<request json>'
// Prints the reply as one JSON line.
import net from 'node:net';

const SOCKET = process.env.SUPERVISOR_SOCKET ?? '/run/sup/sock';
const req = JSON.parse(process.argv[2]);

const sock = net.createConnection(SOCKET, () => sock.write(JSON.stringify(req) + '\n'));
let buf = '';
sock.on('data', (d) => (buf += d));
sock.on('end', () => process.stdout.write(buf));
sock.on('error', (e) => {
  console.error(`supervisor not reachable: ${e.message}`);
  process.exit(2);
});
