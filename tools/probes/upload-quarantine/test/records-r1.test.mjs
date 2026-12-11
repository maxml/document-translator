// Review round 1, reader test for record 0020: a measured row Qn and the table row Qn describe the same question.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, '..', '..', '..', '..');
const text = readFileSync(path.join(repo, 'docs', 'adr', '0020-upload-quarantine-state-machine.md'), 'utf8');

const measured = (q) => text.split('\n').find((l) => l.startsWith(`- ${q} `)) ?? '';
const tableRow = (q) => text.split('\n').find((l) => l.startsWith(`| ${q}:`)) ?? '';

test('record 0020: measured row Q7 and table row Q7 are about the same question', () => {
  const topic = (s) => (/scanner/i.test(s) ? 'scanner outage' : /blocked sender|refused_account_blocked/i.test(s) ? 'blocked sender' : 'other');
  assert.equal(topic(measured('Q7')), topic(tableRow('Q7')), `measured: ${measured('Q7')}\ntable: ${tableRow('Q7')}`);
});
