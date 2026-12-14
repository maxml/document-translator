// Letter case is judged exactly as lower-casing the text and looking for the lower-case term:
// a fast pre-filter must neither miss such a hit nor add one.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makeTree, cleanupTrees, runTool, writeFiles } from './testkit.mjs';

after(cleanupTrees);

function gate(term, content) {
  const dir = makeTree({ 'deny.txt': `# made-up fixture term\n${term}\n` });
  writeFiles(dir, { 'material/a.txt': content });
  const env = { ENTRY_DENY_LIST: path.join(dir, 'deny.txt') };
  return runTool('entry-gate.mjs', ['--json', 'material'], { cwd: dir, env });
}

describe('letter case in file content', () => {
  it('upper case is found', () => {
    assert.equal(gate('zzcase-codename', 'x ZZCASE-CODENAME y\n').code, 1);
  });

  it('the Kelvin sign is the letter k in lower case and is found', () => {
    assert.equal(gate('zzkelvin', 'x zzKelvin y\n').code, 1);
  });

  it('a dotted capital I at the end of a term is found as lower() finds it', () => {
    assert.equal(gate('zzdotted-codenai', 'x ZZDOTTED-CODENAİ y\n').code, 1);
  });

  it('the long s is not the letter s in lower case and is not found', () => {
    assert.equal(gate('zzsmall', 'x zzſmall y\n').code, 0);
  });

  it('a text without the term passes', () => {
    assert.equal(gate('zzcase-codename', 'nothing here\n').code, 0);
  });
});
