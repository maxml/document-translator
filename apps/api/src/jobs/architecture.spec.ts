import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const roots = [resolve(__dirname, '../jobs')];
// compose-intake.ts is the composition root that builds the intake's own dependencies; it holds no route.
const sources = roots.flatMap((dir) =>
  readdirSync(dir)
    .filter((name) => name.endsWith('.ts') && !/\.spec\.ts$|^test-helpers\.ts$|^real-fixture\.ts$|^compose-intake\.ts$/.test(name))
    .map((name) => ({ path: join(dir, name), text: readFileSync(join(dir, name), 'utf8') })),
);

const ALLOWED = [
  /^\.\.?\//,
  /^@nestjs\/common$/,
  /^@document-translator\/(intake|shared-types|db|storage|auth|plans|config)$/,
  /^node:(stream|crypto)$/,
  /^zod$/,
];

function importsOf(text: string): string[] {
  return [...text.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+'([^']+)'/g)].map((m) => m[1]);
}

describe('controllers import only intake and shared types and pass the idempotency key to the intake', () => {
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

  test('the API keeps no replay store: the key goes to the intake, whose transaction decides', () => {
    const controller = sources.find((s) => s.path.endsWith('jobs/jobs.controller.ts'))!.text;
    const module = sources.find((s) => s.path.endsWith('jobs/jobs.module.ts'))!.text;
    expect(controller + module).not.toMatch(/@nestjs\/idempotency|@Idempotent|IdempotencyModule/);
    expect(controller).toMatch(/idempotencyKey,/);
    expect(controller).toContain("'idempotency_key_required'");
  });

  test('the controller reads the job through the port and holds no database client', () => {
    const controller = sources.find((s) => s.path.endsWith('jobs/jobs.controller.ts'))!.text;
    expect(controller).not.toMatch(/@document-translator\/db/);
    expect(controller).toContain('this.intake.getStatus(');
  });

  test('listing and cancelling jobs are not routes of this delivery', () => {
    const controller = sources.find((s) => s.path.endsWith('jobs/jobs.controller.ts'))!.text;
    expect(controller).not.toMatch(/@Delete\(|listJobs|cancelJob/);
    expect(controller.match(/@Get\(/g)).toHaveLength(2);
  });
});
