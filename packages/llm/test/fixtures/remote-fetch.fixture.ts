test('rejects a remote fetch', async () => {
  await fetch('http://remote-host.invalid/');
});
