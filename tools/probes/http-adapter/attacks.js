'use strict';
// Raw socket clients for the upload attacks. Each function opens its own connection and reports what the client saw:
// the status of the first response, the seconds to the first response byte (or to the close when there was none),
// the seconds to the close of the connection, and the bytes the client wrote.
const net = require('node:net');

const BOUNDARY = '----probe7f3a91';
const OFFER_CHUNK = 64 * 1024;
const ZEROS = Buffer.alloc(OFFER_CHUNK);

function head(filename) {
  const name = Buffer.isBuffer(filename) ? filename : Buffer.from(filename, 'utf8');
  return Buffer.concat([
    Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="`),
    name,
    Buffer.from('"\r\nContent-Type: application/octet-stream\r\n\r\n'),
  ]);
}
const tail = Buffer.from(`\r\n--${BOUNDARY}--\r\n`);

function requestHead(port, extra) {
  return Buffer.from(
    `POST /upload HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Type: multipart/form-data; boundary=${BOUNDARY}\r\n${extra}`,
  );
}

class Watch {
  constructor(port) {
    this.port = port;
    this.start = process.hrtime.bigint();
    this.sent = 0;
    this.status = null;
    this.answerAt = null;
    this.closedAt = null;
    this.text = '';
    this.socket = net.connect(port, '127.0.0.1');
    this.socket.setNoDelay(true);
    this.closed = new Promise((resolve) => {
      this.socket.on('close', () => {
        this.closedAt = this.closedAt ?? this.elapsed();
        resolve();
      });
    });
    this.socket.on('error', () => undefined);
    this.socket.on('data', (chunk) => {
      if (this.answerAt === null) this.answerAt = this.elapsed();
      if (this.text.length < 65536) this.text += chunk.toString('latin1');
      if (this.status === null) {
        const found = /^HTTP\/1\.[01] (\d{3})/.exec(this.text);
        if (found) this.status = Number(found[1]);
      }
    });
  }

  elapsed() {
    return Number(process.hrtime.bigint() - this.start) / 1e9;
  }

  alive() {
    return !this.socket.destroyed && this.socket.writable;
  }

  async write(buffer) {
    if (!this.alive()) return false;
    this.sent += buffer.length;
    if (this.socket.write(buffer)) return true;
    await Promise.race([new Promise((resolve) => this.socket.once('drain', resolve)), this.closed]);
    return this.alive();
  }

  async sleep(ms) {
    await Promise.race([new Promise((resolve) => setTimeout(resolve, ms)), this.closed]);
  }

  result() {
    const seconds = this.answerAt ?? this.closedAt ?? this.elapsed();
    return {
      status: this.status === null ? 'none' : this.status,
      seconds: Number(seconds.toFixed(1)),
      closedSeconds: Number((this.closedAt ?? this.elapsed()).toFixed(1)),
      clientSent: this.sent,
      body: this.text.split('\r\n\r\n').slice(1).join('\r\n\r\n'),
    };
  }

  async finish(waitMs) {
    await Promise.race([this.closed, new Promise((resolve) => setTimeout(resolve, waitMs))]);
    const result = this.result();
    this.socket.destroy();
    await this.closed;
    return result;
  }
}

// An oversized body with a declared length. The client offers the whole body unless the connection closes first.
async function declared(port, offerBytes, connectionClose) {
  const h = head('big.bin');
  const total = h.length + offerBytes + tail.length;
  const watch = new Watch(port);
  await watch.write(Buffer.concat([requestHead(port, `Content-Length: ${total}\r\n${connectionClose ? 'Connection: close\r\n' : ''}\r\n`), h]));
  let left = offerBytes;
  while (left > 0 && (await watch.write(ZEROS.subarray(0, Math.min(OFFER_CHUNK, left))))) left -= Math.min(OFFER_CHUNK, left);
  if (left === 0) await watch.write(tail);
  return watch.finish(8000);
}

// An endless chunked body: the client stops only at offerBytes or when the connection closes.
async function chunked(port, offerBytes) {
  const h = head('endless.bin');
  const watch = new Watch(port);
  await watch.write(Buffer.concat([requestHead(port, 'Transfer-Encoding: chunked\r\n\r\n')]));
  const piece = (data) => Buffer.concat([Buffer.from(`${data.length.toString(16)}\r\n`), data, Buffer.from('\r\n')]);
  await watch.write(piece(h));
  let sent = 0;
  while (sent < offerBytes && (await watch.write(piece(ZEROS)))) sent += OFFER_CHUNK;
  // The offer ends here: close the body so that a server that answers only at the end of the body can answer.
  if (sent >= offerBytes) await watch.write(Buffer.concat([piece(tail), Buffer.from('0\r\n\r\n')]));
  return watch.finish(8000);
}

// Headers that never end: one more header line every second.
async function slowHeaders(port, maxSeconds) {
  const watch = new Watch(port);
  await watch.write(Buffer.from(`POST /upload HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n`));
  for (let second = 0; second < maxSeconds && watch.alive(); second += 1) {
    await watch.sleep(1000);
    await watch.write(Buffer.from(`X-Slow-${second}: a\r\n`));
  }
  return watch.finish(1000);
}

// A valid body of 6000 bytes delivered 100 bytes per second.
async function slowBody(port, maxSeconds) {
  const pieces = 60;
  const h = head('slow.bin');
  const total = h.length + pieces * 100 + tail.length;
  const watch = new Watch(port);
  await watch.write(Buffer.concat([requestHead(port, `Content-Length: ${total}\r\n\r\n`), h]));
  let second = 0;
  for (; second < Math.min(pieces, maxSeconds) && watch.alive(); second += 1) {
    await watch.sleep(1000);
    await watch.write(Buffer.alloc(100, 97));
  }
  if (second === pieces) await watch.write(tail);
  return watch.finish(3000);
}

// A valid upload that is read to its end, with Connection: close so the response body is the whole answer.
async function valid(port, bytes, filename) {
  const h = head(filename);
  const total = h.length + bytes + tail.length;
  const watch = new Watch(port);
  await watch.write(Buffer.concat([requestHead(port, `Content-Length: ${total}\r\nConnection: close\r\n\r\n`), h]));
  let left = bytes;
  while (left > 0 && (await watch.write(ZEROS.subarray(0, Math.min(OFFER_CHUNK, left))))) left -= Math.min(OFFER_CHUNK, left);
  if (left === 0) await watch.write(tail);
  return watch.finish(30000);
}

function jsonOf(body) {
  const first = body.indexOf('{');
  const last = body.lastIndexOf('}');
  if (first < 0 || last < first) return null;
  try {
    return JSON.parse(body.slice(first, last + 1));
  } catch {
    return null;
  }
}

module.exports = { declared, chunked, slowHeaders, slowBody, valid, jsonOf };
