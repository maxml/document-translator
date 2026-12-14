import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { loadDeadlines } from '@document-translator/config';
import { uploadCeilingBytes } from '../jobs/upload-limit';
import { problemFor } from '../problem';

/**
 * The limits the HTTP server itself enforces, below the framework (DT-055, record 0001). The framework's file
 * interceptor and the parser's own size limit cut the file, but the server keeps reading the socket after the
 * answer, so an oversized or endless body is read in full unless the server stops reading it.
 */
export interface EdgeLimits {
  /** The most one request body may carry; the upload ceiling (UPLOAD_MAX_BYTES). */
  ceilingBytes: number;
  /** Allowance over the ceiling for multipart framing, and for the socket read that was already in flight. */
  framingBytes: number;
  /** How long a client may take to send the request headers (HEADER_DEADLINE_S). */
  headerTimeoutMs: number;
  /** How long a request may take to arrive whole, body included (BODY_DEADLINE_S). */
  requestTimeoutMs: number;
  /** How often the server looks for connections past those deadlines (CONNECTION_CHECK_S); the runtime default is 30 s. */
  checkIntervalMs: number;
  /** How long the socket of a refused request stays open so a listening client can read the answer. */
  graceMs: number;
}

const FRAMING_BYTES = 4096;
const GRACE_MS = 3000;

/** The limits of a process: the ceiling from UPLOAD_MAX_BYTES, the three timeouts from the deadlines module. */
export function edgeLimitsFrom(env: Record<string, string | undefined>): EdgeLimits {
  const { base } = loadDeadlines(env);
  return {
    ceilingBytes: uploadCeilingBytes(env),
    framingBytes: FRAMING_BYTES,
    headerTimeoutMs: Math.round(base.HEADER_DEADLINE_S * 1000),
    requestTimeoutMs: Math.round(base.BODY_DEADLINE_S * 1000),
    checkIntervalMs: Math.round(base.CONNECTION_CHECK_S * 1000),
    graceMs: GRACE_MS,
  };
}

/**
 * Answers 413 upload_too_large without reading the body, stops reading the socket, and destroys it after the grace
 * period. The http server resumes the socket to throw away an unread body once the answer is out, and that read is
 * the whole body; the resume is turned off for this socket.
 */
function refuse(request: IncomingMessage, response: ServerResponse, limits: EdgeLimits, detail: string): void {
  if (!response.headersSent) {
    const problem = problemFor('upload_too_large', detail, randomUUID());
    const body = JSON.stringify(problem);
    response.writeHead(problem.status, {
      'content-type': 'application/problem+json',
      'content-length': String(Buffer.byteLength(body)),
    });
    response.end(body);
  }
  // When the framework has already answered (the parser cut the file), the socket is still stopped the same way.
  const socket = request.socket;
  socket.pause();
  socket.resume = () => socket;
  setTimeout(() => socket.destroy(), limits.graceMs).unref();
}

/**
 * Puts the three limits on the Node server of a built app:
 * - a declared Content-Length over the ceiling is refused before one body byte is read;
 * - the bytes taken off the socket are counted beside the http parser, and the request is refused and the socket
 *   closed once more than the ceiling plus the allowance has arrived, whatever the request declared (a chunked body
 *   has no length, a body longer than its declared length is cut by the parser);
 * - the header timeout, the request timeout and the connection checking interval are set explicitly, because the
 *   runtime defaults (60 s, none for Fastify, 30 s) hold a slow client for more than a minute.
 */
export function installEdgeLimits(server: Server, limits: EdgeLimits): void {
  server.headersTimeout = limits.headerTimeoutMs;
  server.requestTimeout = limits.requestTimeoutMs;
  // Node keeps this as a public field read when the server starts listening; @types/node does not declare it.
  (server as Server & { connectionsCheckingInterval: number }).connectionsCheckingInterval = limits.checkIntervalMs;

  const listeners = server.listeners('request') as Array<(request: IncomingMessage, response: ServerResponse) => void>;
  if (listeners.length === 0) throw new Error('the HTTP adapter registered no request listener');
  server.removeAllListeners('request');
  server.on('request', (request: IncomingMessage, response: ServerResponse) => {
    const allowed = limits.ceilingBytes + limits.framingBytes;
    const declared = Number(request.headers['content-length']);
    if (Number.isFinite(declared) && declared > allowed) {
      refuse(request, response, limits, `The declared size of ${declared} bytes is larger than ${limits.ceilingBytes} bytes.`);
      return;
    }
    // Counted at the socket, not on the request: a listener on the request would start the body flowing before the
    // framework reads it.
    const socket = request.socket;
    const startedAt = socket.bytesRead;
    const count = (): void => {
      if (socket.bytesRead - startedAt > allowed) {
        socket.off('data', count);
        refuse(request, response, limits, `The request body is larger than ${limits.ceilingBytes} bytes.`);
      }
    };
    socket.on('data', count);
    response.once('close', () => socket.off('data', count));
    for (const listener of listeners) listener.call(server, request, response);
  });
}
