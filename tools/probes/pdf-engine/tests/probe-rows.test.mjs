import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...parts) => readFileSync(path.join(root, ...parts), 'utf8');

test('identity.sh reports the engine setting and observed tick', () => {
  const identity = read('identity.sh');
  assert.match(identity, /^(?=[^\n]*docker exec)(?=[^\n]*clitranslator_timeout)[^\n]*$/m, 'identity.sh must read the setting from the engine container');
  const timeoutLine = identity.match(/^[^\n]*default_timeout_seconds=[^\n]*$/m);
  assert.ok(timeoutLine, 'identity.sh must emit default_timeout_seconds');
  assert.doesNotMatch(timeoutLine[0], /field1/, 'identity.sh must not derive the setting from field1');
  assert.match(identity, /^[^\n]*observed_last_tick_seconds=[^\n]*$/m, 'identity.sh must emit observed_last_tick_seconds');
  assert.match(identity, /rows=\([\s\S]*?observed_last_tick_seconds[\s\S]*?\)/m, 'identity.sh must require the observed tick row');
});

test('ranges.sh keeps log and container output out of committed rows', () => {
  const ranges = read('ranges.sh');
  const execLine = ranges.match(/^\s*exec\s*>[^\n]*$/m);
  assert.ok(execLine, 'ranges.sh must redirect its log output');
  assert.doesNotMatch(execLine[0], /2>&1/, 'ranges.sh must not merge logs into committed output');
  const startLine = ranges.match(/^[^\n]*start_translator "\$net"[^\n]*$/m);
  assert.ok(startLine, 'ranges.sh must start the translator for the network');
  assert.match(startLine[0], />\/dev\/null/, 'ranges.sh must suppress the container id');
  const killLines = ranges.split(/\r?\n/).filter(line => line.includes('docker kill "$ek"'));
  assert.ok(killLines.length > 0, 'ranges.sh must contain docker kill for the engine');
  for (const line of killLines) {
    assert.match(line, />\/dev\/null/, 'ranges.sh must suppress docker kill output');
  }
});

test('ranges.sh derives ranges from the page count', () => {
  const ranges = read('ranges.sh');
  assert.doesNotMatch(ranges, /1-3|4-6|7-9|pages=9/m, 'ranges.sh must not hard-code page ranges or a page count');
  assert.match(ranges, /input_pages=/m, 'ranges.sh must report input_pages');
  assert.ok(ranges.includes('whole: rc=0 pages=${N}'), 'ranges.sh must report the whole-document page count');
});

test('ranges.txt contains clean committed result rows', () => {
  const ranges = read('output', 'ranges.txt');
  assert.doesNotMatch(ranges, /^[0-9a-f]{64}$/m, 'ranges.txt must not contain a raw container id');
  assert.doesNotMatch(ranges, /^\[\d{2}:\d{2}:\d{2}\]/m, 'ranges.txt must not contain clock-prefixed logs');
  assert.doesNotMatch(ranges, /^.*WARNING.*$/m, 'ranges.txt must not contain warnings');
  assert.match(ranges, /^pages: whole=\d+ merged=\d+ match=yes$/m, 'ranges.txt must contain the page comparison row');
});

test('identity.txt reports the configured and observed timeout', () => {
  const identity = read('output', 'identity.txt');
  assert.match(identity, /^default_timeout_seconds=60$/m, 'identity.txt must report the configured timeout');
  assert.match(identity, /^observed_last_tick_seconds=(59|60)$/m, 'identity.txt must report the observed last tick');
});

test('identity.txt keeps its fixed probe result rows', () => {
  const identity = read('output', 'identity.txt');
  const envLine = identity.match(/^extra_environment_names=.*$/m);
  assert.ok(envLine, 'identity.txt must report extra_environment_names');
  assert.doesNotMatch(envLine[0], /PROBE_/, 'identity.txt must not expose probe environment names');
  assert.match(identity, /^raised_run_answered=1$/m, 'identity.txt must report the raised run answer');
  assert.match(identity, /^raised_run_attempts=1$/m, 'identity.txt must report the raised run attempt count');
  assert.match(identity, /^largest_value_accepted=300$/m, 'identity.txt must report the largest accepted value');
});

test('placeholders.txt exercises the garbage-answer case', () => {
  const placeholders = read('output', 'placeholders.txt');
  const heading = '[garbage-answer]';
  const start = placeholders.indexOf(heading);
  assert.ok(start >= 0, 'placeholders.txt must contain the garbage-answer section');
  const section = placeholders.slice(start + heading.length).split(/^\[[^\n]*\]$/m, 1)[0];
  const count = section.match(/^count=(\d+)$/m);
  assert.ok(count, 'placeholders.txt garbage-answer section must report count');
  assert.ok(Number(count[1]) >= 1, 'placeholders.txt garbage-answer count must be at least one');
  assert.match(placeholders, /^leftover_placeholders_in_output=0$/m, 'placeholders.txt must report no leftover placeholders');
});

test('bad-input.txt contains five clean input rows', () => {
  const badInput = read('output', 'bad-input.txt');
  const inputs = badInput.split(/\r?\n/).filter(line => line.startsWith('input='));
  assert.equal(inputs.length, 5, 'bad-input.txt must contain exactly five input rows');
  for (const line of inputs) {
    assert.match(line, /exit_code=/, 'bad-input.txt input rows must report exit_code');
    assert.match(line, /output_files=/, 'bad-input.txt input rows must report output_files');
    assert.doesNotMatch(line, /level:/, 'bad-input.txt input rows must not contain level noise');
  }
  assert.match(badInput, /^default_translator=SiliconFlowFree$/m, 'bad-input.txt must report the default translator');
  assert.doesNotMatch(badInput, /unknown/i, 'bad-input.txt must not contain unknown');
});

test('egress.txt contains only stable targets and the internal result row', () => {
  const egress = read('output', 'egress.txt');
  assert.doesNotMatch(egress, /pdfprobe-/m, 'egress.txt must not contain random probe names');
  const addresses = egress.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/gm) || [];
  assert.ok(addresses.every(address => address === '1.1.1.1' || address === '8.8.8.8'), 'egress.txt must not contain other IPv4 addresses');
  assert.match(egress, /^internal: external_hosts=0 output=identical$/m, 'egress.txt must contain the internal result row');
});

test('output text fixtures are ASCII and output is not empty', () => {
  const entries = readdirSync(path.join(root, 'output'));
  assert.ok(entries.length > 0, 'output directory must not be empty');
  const txtFiles = entries.filter(entry => entry.endsWith('.txt'));
  assert.ok(txtFiles.length > 0, 'output directory must contain text fixtures');
  for (const file of txtFiles) {
    const text = read('output', file);
    assert.ok(![...text].some(character => character.charCodeAt(0) > 0x7f), `output/${file} must contain ASCII only`);
  }
});
