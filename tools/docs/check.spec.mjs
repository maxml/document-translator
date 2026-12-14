import { afterEach, test, expect } from '@jest/globals';
import { REPO_ROOT, goodTree, makeTree, cleanupTrees, run } from './testkit.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

afterEach(cleanupTrees);

const FENCE = '`'.repeat(3);
const REST_FRAGMENT = [
  '# REST API',
  '- Provider: the API',
  '- Consumers: the web application',
  '- Guarantees: each route keeps its documented shape',
  '- Specification: [spec](../../specs/rest.md)',
  '- Ticket: DT-040',
  '- Last verified: 2026-12-11',
  '- Conformance test: `apps/api/rest.spec.ts::routes match`'
].join('\n\n') + '\n';
const REST_SPEC = 'line one\nline two\nline three\nline four\nline five\nline six\n';

function checkGood(flag, changes = {}) {
  return run('check.mjs', [flag], makeTree(goodTree(changes)));
}

function expectFailure(result, message, otherMessages = []) {
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(message);
  for (const other of otherMessages) {
    expect(result.stderr).not.toContain(other);
  }
}

function withoutLine(text, unwanted) {
  return text.split('\n').filter((line) => line !== unwanted).join('\n');
}

function contractTree(changes = {}) {
  const files = {
    'docs/contracts/rest-api.md': REST_FRAGMENT,
    'specs/rest.md': REST_SPEC,
    'apps/api/rest.spec.ts': "test('routes match', () => {});\n"
  };
  for (const [path, text] of Object.entries(changes)) {
    if (text === null) {
      delete files[path];
    } else {
      files[path] = text;
    }
  }
  return makeTree(files);
}

function generateAndCheckContracts(dir) {
  const generated = run('contracts.mjs', [], dir);
  expect(generated.status).toBe(0);
  return run('contracts.mjs', ['--check'], dir);
}

function editFile(dir, path, before, after) {
  const filename = join(dir, path);
  const text = readFileSync(filename, 'utf8');
  const edited = text.replace(before, after);
  expect(edited).not.toBe(text);
  writeFileSync(filename, edited);
}

function readme(architecture) {
  return `# Project\n\n## Architecture\n\n${architecture}\n\n## Decisions\n\nSee [decisions](docs/adr/README.md).\n`;
}

function expectContractFailure(changes, message) {
  expectFailure(run('contracts.mjs', ['--check'], contractTree(changes)), message);
}

test('the good tree passes every check, with the runbook pending and the readme not yet judged', () => {
  const result = run('check.mjs', [], makeTree(goodTree()));
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('check: ok');
  expect(result.stdout).toContain('docs/runbook/README.md is pending (DT-063 has not landed)');
  expect(result.stdout).toContain('README.md is not yet judged (DT-070 has not landed)');
});

test('a missing memory file, an architecture onboarding without a section and a memory file without a heading each fail with their own message', () => {
  const base = goodTree();
  const architecture = base['memory/architecture/README.md'].replace('Life of a job', 'Life of a task');
  const cases = [
    { 'memory/projectBrief.md': null },
    { 'memory/architecture/README.md': architecture },
    { 'memory/systemPatterns.md': 'No heading here.\n' }
  ];
  const messages = [
    'memory/projectBrief.md: missing or empty',
    'memory/architecture/README.md: missing section "Life of a job"',
    'memory/systemPatterns.md: must start with a level-1 heading'
  ];
  for (let i = 0; i < cases.length; i += 1) {
    const result = checkGood('--memory', cases[i]);
    const others = messages.filter((_, index) => index !== i);
    expectFailure(result, messages[i], others);
  }
});

test('an index with a dead link, a narrative paragraph or a command block fails, each with its own message, and a rules file without the link to the index or with a dead routed path fails', () => {
  const indexText = goodTree()['docs/README.md'];
  const blocks = [
    '\n## Extra\n\nSee [gone](missing.md).\n',
    '\n## Extra\n\nFirst narrative line.\nSecond narrative line.\nThird narrative line.\nFourth narrative line.\n',
    `\n## Extra\n\n${FENCE}sh\npnpm install\n${FENCE}\n`
  ];
  const messages = [
    'dead link missing.md',
    'paragraph of 4 lines',
    'fenced command block'
  ];
  for (let i = 0; i < blocks.length; i += 1) {
    const result = checkGood('--index', {
      'docs/README.md': indexText + blocks[i]
    });
    expectFailure(result, messages[i], messages.filter((_, index) => index !== i));
  }
  const noContracts = indexText.replaceAll('[contracts](../CONTRACTS.md)', 'contracts');
  expectFailure(
    checkGood('--index', { 'docs/README.md': noContracts }),
    'docs/README.md: no link to CONTRACTS.md'
  );
  const noIndexRules = '# Rules\n\n## Where to look\n\nSee `README.md`.\n';
  expectFailure(
    checkGood('--index', { 'AGENTS.md': noIndexRules }),
    'AGENTS.md: no link to docs/README.md'
  );
  const deadPathRules = '# Rules\n\n## Where to look\n\nSee [the index](docs/README.md) and `docs/missing/`.\n';
  expectFailure(
    checkGood('--index', { 'AGENTS.md': deadPathRules }),
    'routed path docs/missing/ does not exist'
  );
  expectFailure(
    checkGood('--index', { 'docs/decisions/DT-063.md': 'section: none\n' }),
    'dead link runbook/README.md'
  );
  expect(run('check.mjs', ['--index'], REPO_ROOT).status).toBe(0);
});

test('a contract fragment with a missing field, a dead specification link, a copied specification, a duplicate name or an unlisted name fails, a missing fragment is pending without its ticket\'s decision fragment and fails with it', () => {
  const validDir = contractTree();
  const valid = generateAndCheckContracts(validDir);
  expect(valid.status).toBe(0);
  expect(valid.stdout).toContain('contracts: rest-api: present');
  expect(valid.stdout).toContain('contracts: mcp-tools: pending (DT-042 has not landed)');
  expectContractFailure(
    { 'docs/contracts/rest-api.md': REST_FRAGMENT.replace('- Provider: the API\n', '') },
    'contracts: docs/contracts/rest-api.md: missing field "Provider"'
  );
  expectContractFailure(
    { 'docs/contracts/rest-api.md': REST_FRAGMENT.replace('../../specs/rest.md', '../../specs/missing.md') },
    'dead specification link'
  );
  expectContractFailure(
    { 'docs/contracts/rest-api.md': `${REST_FRAGMENT}\nline two\nline three\nline four\nline five\nline six\n` },
    'copies 5 lines of its specification'
  );
  const duplicate = REST_FRAGMENT.replace('- Ticket: DT-040', '- Ticket: DT-042');
  expectContractFailure(
    { 'docs/contracts/mcp-tools.md': duplicate },
    'contract name'
  );
  expectContractFailure(
    { 'docs/contracts/extra.md': REST_FRAGMENT.replace('# REST API', '# Extra') },
    'docs/contracts/extra.md: is not on the list of boundaries'
  );
  const noFragment = { 'docs/contracts/rest-api.md': null };
  const withDecision = run(
    'contracts.mjs',
    ['--check'],
    contractTree({ ...noFragment, 'docs/decisions/DT-040.md': 'section: none\n' })
  );
  expectFailure(
    withDecision,
    'boundary rest-api has no fragment docs/contracts/rest-api.md although docs/decisions/DT-040.md exists'
  );
  const pending = generateAndCheckContracts(contractTree(noFragment));
  expect(pending.status).toBe(0);
  expect(pending.stdout).toContain('contracts: rest-api: pending (DT-040 has not landed)');
  editFile(
    validDir,
    'CONTRACTS.md',
    'each route keeps its documented shape',
    'each route keeps its edited shape'
  );
  expectFailure(
    run('contracts.mjs', ['--check'], validDir),
    'CONTRACTS.md is out of date or was edited by hand'
  );
  const conformanceDir = contractTree({
    'docs/contracts/rest-api.md': REST_FRAGMENT.replace(
      '- Conformance test: `apps/api/rest.spec.ts::routes match`',
      '- Conformance test: none yet: nothing covers the routes'
    )
  });
  expect(generateAndCheckContracts(conformanceDir).status).toBe(0);
  expect(run('contracts.mjs', ['--check'], REPO_ROOT).status).toBe(0);
});

test('a readme with an architecture essay fails beside the DT-070 decision fragment and passes without it, and a rules file with a copied table and a memory file with a status line each fail', () => {
  const badArchitecture = Array.from({ length: 30 }, (_, i) => `- line ${i + 1}`).join('\n');
  const badReadme = readme(badArchitecture);
  const unjudged = checkGood('--readme', { 'README.md': badReadme });
  expect(unjudged.status).toBe(0);
  expect(unjudged.stdout).toContain('README.md is not yet judged');
  const judged = checkGood('--readme', {
    'README.md': badReadme,
    'docs/decisions/DT-070.md': 'section: none\n'
  });
  expectFailure(judged, 'section "Architecture" has 30 lines, the limit is 25');
  expect(judged.stderr).toContain('has no link to memory/architecture/README.md');
  const shortReadme = readme('See [architecture](memory/architecture/README.md).');
  const shortResult = checkGood('--readme', {
    'README.md': shortReadme,
    'docs/decisions/DT-070.md': 'section: none\n'
  });
  expect(shortResult.status).toBe(0);
  const copiedRules = '# Rules\n\n## Where to look\n\nSee [the index](docs/README.md).\n\n| Question | Source | Where |\n| What the system does now | The code | [the code](../README.md) |\n';
  expectFailure(
    checkGood('--index', { 'AGENTS.md': copiedRules }),
    'copies 2 rows of the routing table'
  );
  const patterns = goodTree()['memory/systemPatterns.md'] + '\nWork in progress on the queue.\n';
  expectFailure(
    checkGood('--memory', { 'memory/systemPatterns.md': patterns }),
    'status word "in progress"'
  );
  const real = run('check.mjs', [], REPO_ROOT);
  expect(real.status).toBe(0);
  expect(real.stdout).toContain('README.md is not yet judged');
});

test('a secret or build path present in one ignore file and absent from the other fails in both directions', () => {
  const aiignore = goodTree()['.aiignore'];
  const cases = [
    [{ '.aiignore': withoutLine(aiignore, '.env.*') }, '.aiignore: does not list .env.*'],
    [{ '.aiignore': withoutLine(aiignore, 'dist/') }, '.aiignore: does not list dist/'],
    [{ '.aiignore': aiignore.replace('.env.*', '.env.*\n.npmrc') }, '.gitignore: does not list .npmrc']
  ];
  for (const [changes, message] of cases) {
    expectFailure(checkGood('--ignore-files', changes), message);
  }
  expect(run('check.mjs', ['--ignore-files'], REPO_ROOT).status).toBe(0);
});
