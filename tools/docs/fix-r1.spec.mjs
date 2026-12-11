import { afterEach, test, expect } from '@jest/globals';
import { goodTree, makeTree, cleanupTrees, run } from './testkit.mjs';

afterEach(cleanupTrees);

const contract = (ticket) => [
  '# REST API',
  '- Provider: the API',
  '- Consumers: the web application',
  '- Guarantees: each route keeps its documented shape',
  '- Specification: [spec](../../specs/rest.md)',
  `- Ticket: ${ticket}`,
  '- Last verified: 2026-12-11',
  '- Conformance test: `apps/api/rest.spec.ts::routes match`',
].join('\n\n') + '\n';

const restTree = (ticket) => makeTree(goodTree({
  'specs/rest.md': ['line one', 'line two', 'line three', 'line four', 'line five', 'line six'].join('\n') + '\n',
  'apps/api/rest.spec.ts': 'test(\'routes match\', () => {});\n',
  'docs/contracts/rest-api.md': contract(ticket),
}));

test('a contract fragment whose Ticket differs from the boundary list fails', () => {
  const bad = run('contracts.mjs', ['--check'], restTree('DT-041'));
  expect(bad.status).toBe(1);
  expect(bad.stderr).toContain('Ticket is DT-041, the boundary list says DT-040');
  const dir = restTree('DT-040');
  expect(run('contracts.mjs', [], dir).status).toBe(0);
  expect(run('contracts.mjs', ['--check'], dir).status).toBe(0);
});

const memory = (body) => `# System patterns\n\nThe conventions.\n\n${body}\n`;
const memoryRun = (body) => run('check.mjs', ['--memory'], makeTree(goodTree({ 'memory/systemPatterns.md': memory(body) })));

test('a memory file with a task list item or a dated log line fails', () => {
  const task = memoryRun('- [ ] write the queue chapter');
  expect(task.status).toBe(1);
  expect(task.stderr).toContain('task list item');
  const done = memoryRun('- [x] done item');
  expect(done.status).toBe(1);
  expect(done.stderr).toContain('task list item');
  const dated = memoryRun('2026-12-11: changed the queue');
  expect(dated.status).toBe(1);
  expect(dated.stderr).toContain('dated log line');
  expect(memoryRun('- A plain bullet about the queue.').status).toBe(0);
});

const gitignore = [
  '# Secrets and local configuration',
  '.env',
  '',
  '.npmrc',
  '',
  '# Local agent configuration. It can hold a bearer token.',
  '.mcp.json',
  '',
  '# Dependencies and build output',
  'dist/',
  '',
].join('\n');
const ignoreRun = (ai) => run('check.mjs', ['--ignore-files'], makeTree(goodTree({
  '.gitignore': gitignore,
  '.aiignore': ai,
})));

test('a path that sits in a group of the ignore file with no comment, or under a heading that mentions a token, is compared', () => {
  const ok = ignoreRun('# Secrets\n.env\n.npmrc\n.mcp.json\n\n# Build output\ndist/\n');
  expect(ok.status).toBe(0);
  const noNpmrc = ignoreRun('# Secrets\n.env\n.mcp.json\n\n# Build output\ndist/\n');
  expect(noNpmrc.status).toBe(1);
  expect(noNpmrc.stderr).toContain('.npmrc');
  const noMcp = ignoreRun('# Secrets\n.env\n.npmrc\n\n# Build output\ndist/\n');
  expect(noMcp.status).toBe(1);
  expect(noMcp.stderr).toContain('.mcp.json');
});
