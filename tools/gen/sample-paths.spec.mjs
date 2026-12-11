import { test, expect } from '@jest/globals';
import { cleanup, gen, tmpRepo } from './testkit.mjs';

const REGISTRY = 'docs/sample-paths/DT-300.json';
const tree = (registry) => ({
  [REGISTRY]: typeof registry === 'string' ? registry : `${JSON.stringify(registry)}\n`,
  'samples/uk.md': 'text\n',
  'samples/more/a.md': 'text\n',
});

function run(files) {
  const dir = tmpRepo(files);
  try {
    return gen('docs.mjs', dir);
  } finally {
    cleanup(dir);
  }
}

test.each([
  ['paths only', { paths: ['samples/uk.md'] }],
  ['ticket and paths', { ticket: 'DT-300', paths: ['samples/'] }],
  [
    'ticket, description and paths',
    {
      ticket: 'DT-300',
      description: 'Where text of another language lives.',
      paths: ['samples/', 'samples/more/a.md'],
    },
  ],
])('the registry shape %s passes', (_name, registry) => {
  const res = run(tree(registry));
  expect({ status: res.status, err: res.err }).toEqual({ status: 0, err: '' });
});

test.each([
  ['a directory without the trailing slash', { paths: ['samples/more'] }, 'must end with a slash'],
  ['a path that does not exist', { paths: ['samples/missing.md'] }, 'samples/missing.md'],
  ['a directory entry that does not exist', { paths: ['nowhere/'] }, 'nowhere/'],
  ['a ticket that is not the file name', { ticket: 'DT-301', paths: ['samples/'] }, 'DT-300'],
  ['an unknown key', { paths: ['samples/'], note: 'x' }, 'note'],
  ['a description that is not text', { paths: ['samples/'], description: 3 }, 'description'],
  ['an empty list', { paths: [] }, 'paths'],
  ['no list', { ticket: 'DT-300' }, 'paths'],
  ['a parent segment', { paths: ['samples/../samples/uk.md'] }, '..'],
  ['an absolute path', { paths: ['/etc/hosts'] }, '/etc/hosts'],
  ['a home path', { paths: ['~/notes.md'] }, '~'],
  ['a list entry that is not text', { paths: [5] }, 'string'],
])('the registry with %s fails and names the file', (_name, registry, word) => {
  const res = run(tree(registry));
  expect(res.status).not.toBe(0);
  expect(res.err).toContain(REGISTRY);
  expect(res.err).toContain(word);
});

test('text that is not JSON, and a file name that is not a ticket, fail', () => {
  const broken = run(tree('{ not json'));
  expect(broken.status).not.toBe(0);
  expect(broken.err).toContain(REGISTRY);
  const misnamed = run({ 'docs/sample-paths/notes.json': '{"paths":["a"]}\n' });
  expect(misnamed.status).not.toBe(0);
  expect(misnamed.err).toContain('docs/sample-paths/notes.json');
});
