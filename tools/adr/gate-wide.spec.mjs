// A term with a character above U+00FF is found in a UTF-16 file that holds no 0x00 byte at all.
import { after, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makeTree, cleanupTrees, runTool, writeFiles } from './testkit.mjs';

after(cleanupTrees);

const WIDE = 'ззфікстура';

function gate(files) {
  const dir = makeTree({ 'deny.txt': `# made-up fixture term\n${WIDE}\n` });
  writeFiles(dir, files);
  const env = { ENTRY_DENY_LIST: path.join(dir, 'deny.txt') };
  return runTool('entry-gate.mjs', ['--json', 'material'], { cwd: dir, env });
}

it('a wide term in a UTF-16LE file with no NUL byte is refused', () => {
  const r = gate({ 'material/a.txt': Buffer.from(WIDE, 'utf16le') });
  assert.equal(Buffer.from(WIDE, 'utf16le').includes(0), false, 'the fixture must hold no NUL byte');
  assert.equal(r.code, 1, JSON.stringify(r.json));
});

it('a wide term in UTF-8 text is refused', () => {
  assert.equal(gate({ 'material/a.txt': `x ${WIDE} y\n` }).code, 1);
});

it('a clean file passes', () => {
  assert.equal(gate({ 'material/a.txt': 'clean\n' }).code, 0);
});
