import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// A consumer (the api, the worker, the queue package) loads the config package by its name, so it reaches only what the
// package's `exports` map points at. Each export target `./dist/<path>.js` is built from `src/<path>.ts`.
const packageDir = join(__dirname, '..', '..');
const manifest = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as {
  exports: Record<string, string | { default?: string; require?: string; import?: string }>;
};

function sourceOf(target: string): string {
  const match = /^\.\/dist\/(.+)\.js$/.exec(target);
  if (!match) throw new Error(`unexpected export target ${target}`);
  return join(packageDir, 'src', match[1]);
}

function exportedModules(): Array<{ key: string; module: Record<string, unknown> }> {
  return Object.entries(manifest.exports).map(([key, value]) => {
    const target = typeof value === 'string' ? value : (value.require ?? value.default ?? value.import ?? '');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return { key, module: require(sourceOf(target)) as Record<string, unknown> };
  });
}

describe('the deadlines reach a caller through the config package', () => {
  it('some export of the package gives loadDeadlines and assertDeadlines', () => {
    const reachable = exportedModules().filter(
      ({ module }) => typeof module.loadDeadlines === 'function' && typeof module.assertDeadlines === 'function',
    );
    expect(reachable.map(({ key }) => key)).not.toEqual([]);
  });

  it('loading through that export gives the shipped values and passes the check on the registered kinds', () => {
    const entry = exportedModules().find(({ module }) => typeof module.loadDeadlines === 'function');
    expect(entry).toBeDefined();
    const load = entry!.module.loadDeadlines as (env: Record<string, string | undefined>) => {
      fencedTransactionTimeoutS: number;
      unitHandlerDeadlineS: number;
      textJobDeadlineS(bytes: number): number;
      pdfJobDeadlineS(pages: number): number;
    };
    const assert = entry!.module.assertDeadlines as (d: unknown, kinds: readonly string[]) => void;
    const d = load({});
    expect([d.fencedTransactionTimeoutS, d.unitHandlerDeadlineS, d.textJobDeadlineS(170000), d.pdfJobDeadlineS(400)]).toEqual([
      10, 3200, 7110, 13140,
    ]);
    expect(() => assert(d, ['finalize', 'inspect-upload', 'transcript-fetch', 'chat-turn', 'unit', 'prepare', 'pdf-run'])).not.toThrow();
  });
});
