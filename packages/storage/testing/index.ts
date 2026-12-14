import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const roots: string[] = [];

export async function makeRoot(): Promise<string> {
  const dir: string = await fsp.mkdtemp(path.join(os.tmpdir(), 'dt017-'));
  roots.push(dir);
  return dir;
}

export async function removeRoots(): Promise<void> {
  const dirs = roots.splice(0, roots.length);
  await Promise.all(dirs.map((dir) => fsp.rm(dir, { recursive: true, force: true })));
}

export function roomyOptions(root: string, extra: object = {}) {
  return {
    root,
    freeSpaceFloorBytes: 1,
    freeSpaceFloorPercent: 0,
    volumeSpace: async () => ({ freeBytes: 1e15, totalBytes: 2e15 }),
    ...extra,
  };
}

export async function walkFiles(dir: string): Promise<string[]> {
  const found: string[] = [];
  const visit = async (current: string): Promise<void> => {
    for (const entry of await fsp.readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await visit(full);
      else if (entry.isFile()) found.push(path.relative(dir, full).split(path.sep).join('/'));
    }
  };
  await visit(dir);
  return found.sort();
}

export async function filesNamed(root: string, name: string): Promise<string[]> {
  return (await walkFiles(root)).filter((file) => file.split('/').pop() === name);
}

export function sha256(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

export function fillBuffer(size: number, seed = 1): Buffer {
  const out = Buffer.alloc(size);
  let state = (Math.imul(seed, 2654435761) ^ 0x9e3779b9) >>> 0 || 1;
  for (let i = 0; i < size; i++) {
    state = (state ^ (state << 13)) >>> 0;
    state = (state ^ (state >>> 17)) >>> 0;
    state = (state ^ (state << 5)) >>> 0;
    out[i] = (state >>> 8) & 0xff;
  }
  return out;
}

export class ControlledSource extends Readable {
  pulls = 0;
  sent = 0;

  _read(): void {
    this.pulls += 1;
  }

  send(chunk: Buffer): void {
    this.sent += chunk.length;
    this.push(chunk);
  }

  finish(): void {
    this.push(null);
  }

  fail(error: Error): void {
    this.destroy(error);
  }
}

export async function waitFor(predicate: () => Promise<boolean> | boolean, timeoutMs = 10000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) return;
    if (Date.now() >= deadline) throw new Error(`waitFor timed out after ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
