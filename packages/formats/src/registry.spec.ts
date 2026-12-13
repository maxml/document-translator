// The answer to "add a new format in 10 minutes", measured by the first test below: the fixture adapter
// (src/testing/fixture-adapter/index.ts, 28 lines) is written in one editing step, the only change to the tree is
// copying that one directory into src/adapters/, and one run of the generator registers it. Authoring took one
// tool call (well under the 10 minutes); the generator run takes under a second.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runConformanceSuite } from './conformance';
import { FormatError } from './errors';
import { adapter as markdownAdapter } from './adapters/markdown';
import { acceptedFormats, createRegistry, readDocument, writeDocument } from './index';
import { adapter as fixtureAdapter } from './testing/fixture-adapter';

const repo = resolve(__dirname, '../../..');
const barrels = join(repo, 'tools/gen/barrels.mjs');
const run = (root: string, ...args: string[]) =>
  spawnSync(process.execPath, [barrels, '--root', root, ...args], { encoding: 'utf8' });

function tempRepo(withFixture: boolean): string {
  const root = mkdtempSync(join(tmpdir(), 'formats-gen-'));
  mkdirSync(join(root, 'tools/gen'), { recursive: true });
  cpSync(join(repo, 'tools/gen/barrels.config.formats.json'), join(root, 'tools/gen/barrels.config.formats.json'));
  const adapters = join(root, 'packages/formats/src/adapters');
  cpSync(join(repo, 'packages/formats/src/adapters/markdown/index.ts'), join(adapters, 'markdown/index.ts'));
  if (withFixture) cpSync(join(repo, 'packages/formats/src/testing/fixture-adapter'), join(adapters, 'upper'), { recursive: true });
  return root;
}

describe('format registry', () => {
  it('a fixture adapter directory is picked up by the generator and passes the conformance suite', () => {
    const root = tempRepo(false);
    try {
      expect(run(root).status).toBe(0);
      const before = readFileSync(join(root, 'packages/formats/src/generated/adapters.ts'), 'utf8');
      expect(before).toContain("id: 'markdown'");
      expect(before).not.toContain("id: 'upper'");
      expect(run(root, '--check').status).toBe(0);

      // the only change: one new directory
      cpSync(join(repo, 'packages/formats/src/testing/fixture-adapter'), join(root, 'packages/formats/src/adapters/upper'), { recursive: true });
      const stale = run(root, '--check');
      expect(stale.status).toBe(1);
      expect(stale.stderr).toContain('packages/formats/src/generated/adapters.ts is out of date');
      expect(run(root).status).toBe(0);
      const after = readFileSync(join(root, 'packages/formats/src/generated/adapters.ts'), 'utf8');
      expect(after).toContain("id: 'upper'");
      expect(after).toContain("id: 'markdown'");
      expect(run(root, '--check').status).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('the registry the package builds from the generated barrel offers, detects, reads and writes a format added as one directory', () => {
    const root = mkdtempSync(join(tmpdir(), 'formats-runtime-'));
    try {
      // a copy of the package (without its specs) in a temporary tree, with one new adapter directory
      cpSync(join(repo, 'packages/formats/src'), join(root, 'packages/formats/src'), {
        recursive: true,
        filter: (source) => !source.endsWith('.spec.ts') && !source.endsWith('/fixtures'),
      });
      cpSync(join(repo, 'packages/shared-types/src/errors'), join(root, 'packages/shared-types/src/errors'), { recursive: true });
      mkdirSync(join(root, 'tools/gen'), { recursive: true });
      cpSync(join(repo, 'tools/gen/barrels.config.formats.json'), join(root, 'tools/gen/barrels.config.formats.json'));
      cpSync(join(repo, 'packages/formats/src/testing/fixture-adapter'), join(root, 'packages/formats/src/adapters/upper'), { recursive: true });
      expect(run(root).status).toBe(0);

      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const generated = require(join(root, 'packages/formats/src/index.ts')) as typeof import('./index');
      // the formats the package ships (Markdown and PDF), plus the one new directory
      expect(acceptedFormats()).toEqual(expect.arrayContaining(['markdown', 'pdf']));
      expect(acceptedFormats()).not.toContain('upper');
      expect(generated.acceptedFormats()).toEqual([...acceptedFormats(), 'upper'].sort());
      const input = { name: 'a.upper', bytes: Buffer.from('HELLO\nWORLD\n') };
      expect(generated.registry.detect(input)?.id).toBe('upper');
      const document = generated.readDocument(input);
      expect(document.meta.format).toBe('upper');
      expect(Buffer.from(generated.writeDocument(document)).toString()).toBe('HELLO\nWORLD\n');
      expect(generated.readDocument({ name: 'a.md', bytes: Buffer.from('# Hi\n') }).meta.format).toBe('markdown');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('the refusal of an unknown file lists the ids of the adapters the registry was built with', () => {
    const registry = createRegistry([markdownAdapter, fixtureAdapter]);
    const refused = (() => {
      try {
        registry.read({ name: 'photo.png', bytes: Buffer.from([0x89, 0x50]) });
      } catch (caught) {
        return caught as FormatError;
      }
      throw new Error('expected a refusal');
    })();
    expect(refused).toBeInstanceOf(FormatError);
    expect(refused.code).toBe('unsupported_type');
    expect(refused.message).toContain('Accepted types: markdown, upper.');
    expect(createRegistry([fixtureAdapter]).ids()).toEqual(['upper']);
    expect(() => createRegistry([fixtureAdapter]).read({ name: 'photo.png', bytes: Buffer.from([1]) })).toThrow(/Accepted types: upper\./);
  });

  it('the real barrel is current', () => {
    const result = run(repo, '--check');
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('the generator refuses an adapter directory without an index', () => {
    const root = tempRepo(true);
    try {
      writeFileSync(join(root, 'packages/formats/src/adapters/upper/extra.ts'), 'export {};\n');
      rmSync(join(root, 'packages/formats/src/adapters/upper/index.ts'));
      expect(run(root).status).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('an unknown type is refused with the list of accepted types', () => {
    let error: unknown;
    try {
      readDocument({ name: 'photo.png', bytes: Buffer.from([0x89, 0x50]) });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(FormatError);
    const refused = error as FormatError;
    expect(refused.code).toBe('unsupported_type');
    expect(refused.status).toBe(415);
    for (const id of acceptedFormats()) expect(refused.message).toContain(id);
    expect(refused.message).toContain('markdown');
    expect(refused.next_step).not.toBe('');
  });

  it('reads and writes through the registry by format id', () => {
    const document = readDocument({ name: 'a.md', bytes: Buffer.from('# Hi\n') });
    expect(document.meta.format).toBe('markdown');
    expect(Buffer.from(writeDocument(document)).toString()).toBe('# Hi\n');
  });
});

runConformanceSuite(fixtureAdapter, {
  own: [{ name: 'a.upper', bytes: Buffer.from('HELLO\nWORLD\n') }],
  others: [{ name: 'a.md', bytes: Buffer.from('# hello\n') }],
});
