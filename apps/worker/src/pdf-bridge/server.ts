import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { TranslateDeps } from '@document-translator/translate';
import { runRegistry } from '../pdf/registry';
import { bridgeTranslate } from './bridge';

const MAX_BODY_BYTES = 1024 * 1024;

/**
 * The bridge listener: `POST /translate` with the run token in `x-run-token` and the string as the body. It answers the
 * translated string as text, or a refusal. It listens on one address (the worker's address on the engine's internal
 * network), never on every address, and logs nothing of the strings.
 */
export function createBridgeServer(getDeps: () => TranslateDeps, deadlineMs: number): Server {
  return createServer((request, response) => {
    const reply = (status: number, body: string): void => {
      response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
      response.end(body);
    };
    if (request.method !== 'POST' || request.url !== '/translate') return reply(404, 'not found');
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) { request.destroy(); return; }
      chunks.push(chunk);
    });
    request.on('error', () => undefined);
    request.on('end', () => {
      const header = request.headers['x-run-token'];
      const token = Array.isArray(header) ? header[0] : header;
      const signal = AbortSignal.timeout(deadlineMs);
      // A caller that goes away (the engine ended its command) stops the work.
      const closed = new AbortController();
      response.on('close', () => closed.abort());
      const text = Buffer.concat(chunks).toString('utf8');
      bridgeTranslate(getDeps(), token, text, AbortSignal.any([signal, closed.signal])).then(
        (answer) => {
          if (answer.status !== 200) return reply(answer.status, answer.reason);
          runRegistry.get(token ?? '')?.answers.set(text, answer.text);
          return reply(200, answer.text);
        },
        () => reply(500, 'bridge error'),
      );
    });
  });
}
