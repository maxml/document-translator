import { ControlledSource, fillBuffer, roomyOptions, waitFor } from './index';

const CHUNK_BYTES = 1048576;

function print(line: unknown): void {
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

async function main(): Promise<void> {
  const [root, keyValue, totalArg] = process.argv.slice(2);
  const totalBytes = Number(totalArg);
  if (!root || !keyValue || !Number.isInteger(totalBytes) || totalBytes <= 0) {
    throw new Error('usage: put-child.ts <root> <key> <totalBytes>');
  }
  const { createFileStore, storageKey } = require('../src');
  const store = await createFileStore(roomyOptions(root));
  print({ ready: true, tempDir: store.tempDir });
  const source = new ControlledSource();
  store.put(storageKey(keyValue), source, { declaredSize: totalBytes }).catch((error: unknown) => {
    process.stderr.write(`put failed: ${String(error)}\n`);
    process.exit(1);
  });
  const half = Math.floor(totalBytes / 2);
  const drained = () => source.pulls > 0 && source.readableLength === 0;
  for (let index = 0; source.sent < half; index++) {
    await waitFor(drained, 60000);
    source.send(fillBuffer(CHUNK_BYTES, index + 1));
  }
  await waitFor(drained, 60000);
  print({ half: true });
  setInterval(() => {}, 1000);
}

main().catch((error: unknown) => {
  process.stderr.write(`${String(error)}\n`);
  process.exit(1);
});
