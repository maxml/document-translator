import { loadDeadlines, pdfSlice, readSlice } from '@document-translator/config';
import type { Server } from 'node:http';
import { translateDeps } from '../translate/context';
import { createBridgeServer } from './server';

export const order = 60;

let server: Server | undefined;

/**
 * Starts the translator bridge of the PDF engine on the worker's address on the engine's internal network. The
 * dependencies are read when a call arrives, after the worker has set them. Repeating the start is harmless.
 */
export async function run(): Promise<void> {
  if (server !== undefined) return;
  const { PDF_BRIDGE_HOST, PDF_BRIDGE_PORT } = readSlice(pdfSlice, process.env);
  const deadlines = loadDeadlines(process.env);
  const listener = createBridgeServer(translateDeps, deadlines.bridgeDeadlineS * 1000);
  await new Promise<void>((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(PDF_BRIDGE_PORT, PDF_BRIDGE_HOST, () => resolve());
  });
  server = listener;
}

export async function stop(): Promise<void> {
  const current = server;
  server = undefined;
  if (current === undefined) return;
  await new Promise<void>((resolve) => current.close(() => resolve()));
}
