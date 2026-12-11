// Regression tests written by the review of DT-094 round 1. Each asserts a property of the ticket's
// acceptance, not a mechanism: a fixture that breaks a document role must fail its check.
import { afterEach, test, expect } from '@jest/globals';
import { REPO_ROOT, goodTree, makeTree, cleanupTrees, run } from './testkit.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

afterEach(cleanupTrees);

const SPEC_LINES = Array.from({ length: 10 }, (_, i) => `Rule ${i + 1}: the route answers with shape number ${i + 1}.`);

function fragment({ conformance = '`apps/api/rest.spec.ts::routes match`', extra = '' } = {}) {
  return [
    '# REST API',
    '- Provider: the API',
    '- Consumers: the web application',
    '- Guarantees: each route keeps its documented shape',
    '- Specification: [spec](../../specs/rest.md)',
    '- Ticket: DT-040',
    '- Last verified: 2026-12-11',
    `- Conformance test: ${conformance}`,
  ].join('\n\n') + `\n${extra}`;
}

function contractTree(files) {
  return makeTree({
    'specs/rest.md': `${SPEC_LINES.join('\n')}\n`,
    'apps/api/rest.spec.ts': "test('routes match', () => {});\n",
    ...files,
  });
}

// A4: "a conformance test that exists". A file that exists but holds no test of that name is not a test that exists.
test('A4: a fragment whose conformance test names a test the file does not hold fails the check', () => {
  const dir = contractTree({
    'docs/contracts/rest-api.md': fragment({ conformance: '`apps/api/rest.spec.ts::a test nobody wrote`' }),
  });
  expect(run('contracts.mjs', [], dir).status).not.toBe(0);
  const result = run('contracts.mjs', ['--check'], dir);
  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(/conformance/i);
});

// A4: "a fragment that copies more than three lines of its specification" fails; the ticket counts lines, not one unbroken run.
test('A4: a fragment that copies six lines of its specification in two runs of three fails the check', () => {
  const copied = `\n${SPEC_LINES.slice(0, 3).join('\n')}\nOur own note between the copies.\n${SPEC_LINES.slice(4, 7).join('\n')}\n`;
  const dir = contractTree({ 'docs/contracts/rest-api.md': fragment({ extra: copied }) });
  const result = run('contracts.mjs', [], dir);
  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(/cop(y|ies)/);
});

// A5: a rules file that copies the routing table fails. A real copy into AGENTS.md at the root rewrites the links so they resolve there.
test('A5: AGENTS.md with the source table copied and its links rebased to the root fails the check', () => {
  const copied = [
    '# Rules',
    '',
    '## Where to look',
    '',
    'See [the index](docs/README.md).',
    '',
    '| Question | Source | Where |',
    '| --- | --- | --- |',
    '| What the system does now | The code | [the code](README.md) |',
    '| What a boundary does | The contract | [contracts](CONTRACTS.md) |',
    '| Why it was decided | The record | [records](docs/adr/README.md) |',
    '',
  ].join('\n');
  const result = run('check.mjs', ['--index'], makeTree(goodTree({ 'AGENTS.md': copied })));
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('AGENTS.md');
  expect(result.stderr).toMatch(/cop(y|ies)/);
});

// A2: "an index with ... a narrative paragraph ... fails". The repository writes one paragraph per line, so a narrative is a long line.
test('A2: an index with a narrative paragraph written as the repository writes Markdown (one line) fails the check', () => {
  const sentence = 'The worker takes a job from the queue, reads the document, splits it into segments and sends each segment to the engine. ';
  const narrative = sentence.repeat(6).trim();
  const index = goodTree()['docs/README.md'] + `\n## Background\n\n${narrative}\n`;
  const result = run('check.mjs', ['--index'], makeTree(goodTree({ 'docs/README.md': index })));
  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(/paragraph/);
});

// A5: once DT-070 has landed, a README architecture section that is an essay fails, whatever its paragraphs' line breaks.
test('A5: a README architecture essay of long one-line paragraphs fails beside the DT-070 decision fragment', () => {
  const paragraph = 'The API accepts an upload, stores it, records a job and returns its id; the worker then translates it segment by segment. '.repeat(5).trim();
  const essay = Array.from({ length: 20 }, () => paragraph).join('\n\n');
  const readme = `# Project\n\n## Architecture\n\nSee [architecture](memory/architecture/README.md).\n\n${essay}\n\n## Decisions\n\nSee [decisions](docs/adr/README.md).\n`;
  const result = run('check.mjs', ['--readme'], makeTree(goodTree({ 'README.md': readme, 'docs/decisions/DT-070.md': 'section: none\n' })));
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Architecture');
});

// A2: "any other link that does not resolve ... shall fail". A reference-style link is a link.
test('A2: an index with a dead reference-style link fails the check', () => {
  const index = goodTree()['docs/README.md'] + '\n## Extra\n\n- Something else is in [gone][gone].\n\n[gone]: missing.md\n';
  const result = run('check.mjs', ['--index'], makeTree(goodTree({ 'docs/README.md': index })));
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('missing.md');
});

// A6: on the repository's own ignore files, a secret path that .gitignore lists in its secrets section and .aiignore drops fails.
test('A6: the real .gitignore with .npmrc and .mcp.json dropped from the real .aiignore fails the check', () => {
  const gitignore = readFileSync(join(REPO_ROOT, '.gitignore'), 'utf8');
  const aiignore = readFileSync(join(REPO_ROOT, '.aiignore'), 'utf8')
    .split('\n').filter((line) => line !== '.npmrc' && line !== '.mcp.json').join('\n');
  const result = run('check.mjs', ['--ignore-files'], makeTree(goodTree({ '.gitignore': gitignore, '.aiignore': aiignore })));
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('.npmrc');
  expect(result.stderr).toContain('.mcp.json');
});

// Reader test of the durable record: a present fragment reaches CONTRACTS.md with a link that resolves from the root, and OVERVIEW.md names it.
test('reader: a present contract fragment is assembled into CONTRACTS.md with a resolving link and listed in OVERVIEW.md', () => {
  const tree = goodTree();
  delete tree['CONTRACTS.md'];
  const dir = makeTree({
    ...tree,
    'docs/adr/README.md': '# Records\n\n| Record | Title |\n| --- | --- |\n| [0001](0001-one.md) | One |\n',
    'specs/rest.md': `${SPEC_LINES.join('\n')}\n`,
    'apps/api/rest.spec.ts': "test('routes match', () => {});\n",
    'docs/contracts/rest-api.md': fragment(),
  });
  expect(run('contracts.mjs', [], dir).status).toBe(0);
  const contracts = readFileSync(join(dir, 'CONTRACTS.md'), 'utf8');
  expect(contracts).toContain('## REST API');
  expect(contracts).toContain('[spec](specs/rest.md)');
  expect(contracts).not.toContain('No contract has landed yet.');
  expect(run('overview.mjs', [], dir).status).toBe(0);
  const overview = readFileSync(join(dir, 'OVERVIEW.md'), 'utf8');
  expect(overview).toContain('- REST API');
  expect(run('contracts.mjs', ['--check'], dir).status).toBe(0);
  expect(run('overview.mjs', ['--check'], dir).status).toBe(0);
});
