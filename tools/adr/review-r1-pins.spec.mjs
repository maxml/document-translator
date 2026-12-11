// Review round 1 of the ADR tools: green pins for guards no frozen test held (a mutation turns each red).
import { after, it } from 'node:test';
import assert from 'node:assert/strict';
import { TERMS, gateEnv, makeTree, cleanupTrees, runTool } from './testkit.mjs';

after(cleanupTrees);

it('F8 pin: a finding whose path holds a term is never printed, the gate cannot judge instead', () => {
  const dir = makeTree({ [`material/${TERMS.name}.md`]: `see ${TERMS.path}/x\n` });
  for (const args of [['material'], ['--json', 'material']]) {
    const r = runTool('entry-gate.mjs', args, { cwd: dir, env: gateEnv });
    assert.equal(r.code, 2);
    const out = `${r.stdout}${r.stderr}`.toLowerCase();
    assert.ok(!out.includes(TERMS.name.toLowerCase()), 'a deny-list term was printed through a file path');
  }
});
