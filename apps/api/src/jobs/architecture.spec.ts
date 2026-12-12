import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const roots = [resolve(__dirname, '../jobs')];
// compose-intake.ts is the composition root that builds the intake's own dependencies; it holds no route.
const sources = roots.flatMap((dir) =>
  readdirSync(dir)
    .filter((name) => name.endsWith('.ts') && !/\.spec\.ts$|^test-helpers\.ts$|^compose-intake\.ts$/.test(name))
    .map((name) => ({ path: join(dir, name), text: readFileSync(join(dir, name), 'utf8') })),
);

const ALLOWED = [
  /^\.\.?\//,
  /^@nestjs\/(common|idempotency)$/,
  /^@document-translator\/(intake|shared-types|db|storage|auth|plans)$/,
  /^node:(stream|crypto)$/,
  /^zod$/,
];

function importsOf(text: string): string[] {
  return [...text.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+'([^']+)'/g)].map((m) => m[1]);
}

describe('controllers import only intake and shared types and the create route uses the idempotency package', () => {
  test('the directories hold the controllers and modules', () => {
    expect(sources.map((s) => s.path.split('/').slice(-2).join('/'))).toEqual(
      expect.arrayContaining(['jobs/jobs.controller.ts', 'jobs/jobs.module.ts']),
    );
    // one upload route in the product: no module of its own for uploads
    expect(readdirSync(resolve(__dirname, '..'))).not.toContain('uploads');
  });

  test.each(sources.map((s) => [s.path.split('/').slice(-2).join('/'), s]))('%s imports nothing beneath the intake port', (_name, source) => {
    for (const from of importsOf(source.text)) {
      expect([from, ALLOWED.some((rule) => rule.test(from))]).toEqual([from, true]);
    }
    // no database client, queue or raw file system in a controller
    expect(source.text).not.toMatch(/@prisma\/client|from 'pg'|node:fs|@document-translator\/queue|\.\.\/db'/);
    // the intake is reached through its package only, never through a deep path
    expect(source.text).not.toMatch(/@document-translator\/intake\//);
  });

  test('the create route carries the interceptor of the idempotency package, required', () => {
    const controller = sources.find((s) => s.path.endsWith('jobs/jobs.controller.ts'))!.text;
    expect(controller).toMatch(/from '@nestjs\/idempotency'/);
    expect(controller).toMatch(/@Idempotent\(\{[^}]*required: true[^)]*\)\s*async create\(/s);
    expect(sources.find((s) => s.path.endsWith('jobs/jobs.module.ts'))!.text).toContain('IdempotencyModule.forRoot');
  });
});
