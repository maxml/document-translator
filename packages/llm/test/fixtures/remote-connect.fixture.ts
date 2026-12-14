import net from 'node:net';

test('rejects a remote connection', async () => {
  const socket = net.connect({ host: '203.0.113.7', port: 9 });
  await new Promise<void>((_resolve, reject) => {
    socket.once('error', reject);
  });
});
