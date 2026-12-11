import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const text = readFileSync(new URL('./output/run-output.txt', import.meta.url), 'utf8');
const lines = text.split('\n');

function value(source, key) {
  const prefix = `${key}: `;
  const line = source.split('\n').find((l) => l.startsWith(prefix));
  if (line === undefined) {
    throw new Error(`missing row: ${key}`);
  }
  return line.slice(prefix.length).trimEnd();
}

describe('queue-heartbeat probe output', () => {
  it('the run ended without a failure line', () => {
    assert.ok(lines.includes('### result: every step exited 0'));
    assert.equal(lines.some((l) => l.startsWith('FAILED:')), false);
  });

  it('no line starts with FAIL', () => {
    assert.deepEqual(lines.filter((l) => l.startsWith('FAIL')), []);
  });

  it('the live handler is the only delivery and the heartbeat is on', () => {
    assert.equal(Number(value(text, 'deliveries')), 1);
    assert.equal(value(text, 'heartbeat'), 'on');
  });

  it('the handler outlasts the expiry window and finishes once', () => {
    assert.equal(Number(value(text, 'handler seconds')), 30);
    assert.equal(Number(value(text, 'expiry window seconds')), 10);
    assert.equal(Number(value(text, 'handlers finished')), 1);
  });

  it('after SIGKILL the job is delivered again within a minute', () => {
    assert.equal(value(text, 'worker killed with'), 'SIGKILL');
    const seconds = Number(value(text, 'seconds until delivered again'));
    assert.ok(Number.isFinite(seconds));
    assert.ok(seconds > 0);
    assert.ok(seconds < 60);
  });
});
