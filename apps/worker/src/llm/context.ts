import type { createGateway } from '@document-translator/llm';
import type { Gateway } from '@document-translator/llm';

export type FencedWriter = Parameters<typeof createGateway>[0]['fencedWrite'];

// The two pieces the llm start-up hook and the worker entry share. The entry binds the queue's fenced write before the
// hooks run; the hook builds the gateway; the entry reads it afterwards. Neither side imports the other by name.
let fence: FencedWriter | null = null;
let gateway: Gateway | null = null;

export function bindFencedWrite(write: FencedWriter): void {
  fence = write;
}

/** The fenced write the gateway uses; it fails loudly when the entry has not bound one. */
export const boundFencedWrite: FencedWriter = (held, fn, options) => {
  if (fence === null) {
    throw new Error('the fenced write is not bound');
  }

  return fence(held, fn, options);
};

export function setGateway(next: Gateway): void {
  gateway = next;
}

export function getGateway(): Gateway {
  if (gateway === null) {
    throw new Error('the llm start-up hook has not run');
  }

  return gateway;
}

/** The gateway when the start-up hook has built it; null in a worker started without the hook. */
export function currentGateway(): Gateway | null {
  return gateway;
}
