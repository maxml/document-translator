import net from 'node:net';

test('swallows a remote connection error', async () => {
  let socket: net.Socket | undefined;
  try {
    socket = net.connect({ host: '203.0.113.7', port: 9 });
    await new Promise<void>((_resolve, reject) => {
      socket!.once('error', reject);
    });
  } catch {
    // Deliberately swallowed; the shared afterEach must fail this test.
  }
  setTimeout(() => socket?.destroy(), 300);
});
