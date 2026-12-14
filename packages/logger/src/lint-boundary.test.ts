import path from 'node:path';
import { ESLint } from 'eslint';

// AC3 (lane j): a raw `pino` import outside packages/logger fails lint, in EVERY
// workspace that has its own `no-restricted-imports` configuration. apps/api's
// eslint.config.mjs REPLACES the rule per config block (and turns it off for db/, redis/
// and queue/), so a rule added only at the root would be silently clobbered
// there: each row below pins one directory the root rule must survive in.
//
// Decided on the ESLint result (rule id + severity), never on message text.

const ROOT = path.resolve(__dirname, '../../..');

async function lint(filePath: string, code: string) {
  // The nearest eslint.config.mjs of the file decides (what `eslint` run inside each project sees).
  const eslint = new ESLint({ cwd: ROOT });
  const [result] = await eslint.lintText(code, { filePath: path.join(ROOT, filePath) });
  return result?.messages ?? [];
}

const RAW_PINO = "import pino from 'pino';\nexport const l = pino();\n";

describe('raw pino imports outside packages/logger are lint errors', () => {
  it.each([
    'apps/api/src/index.ts',
    'apps/api/src/server.ts',
    'apps/api/src/db/raw-pino.ts',
    'apps/api/src/redis/raw-pino.ts',
    'apps/api/src/queue/raw-pino.ts',
    'apps/api/src/migrations/raw-pino.ts',
    'apps/worker/src/raw-pino.ts',
    'packages/auth/src/raw-pino.ts',
    'packages/shared-types/src/raw-pino.ts',
  ])('%s', async (file) => {
    const messages = await lint(file, RAW_PINO);
    const hit = messages.find((m) => m.ruleId === 'no-restricted-imports');
    expect(hit).toBeDefined();
    expect(hit?.severity).toBe(2);
  });

  it('also rejects a pino subpath import', async () => {
    const messages = await lint(
      'apps/api/src/raw-pino-sub.ts',
      "import { destination } from 'pino/file';\nexport const d = destination;\n",
    );
    expect(messages.find((m) => m.ruleId === 'no-restricted-imports')?.severity).toBe(2);
  });

  // The ORM is a scaffold choice (a produced project keeps only its own), so the row names the
  // ORM the api actually depends on: Prisma.
  const orm = { name: '@prisma/client', code: "import { PrismaClient } from '@prisma/client';" };

  it('keeps the existing api restrictions in force (the ORM import is still banned in apps/api/src)', async () => {
    const messages = await lint('apps/api/src/raw-orm.ts', `${orm.code}\nexport const o = 1;\n`);
    expect(messages.find((m) => m.ruleId === 'no-restricted-imports')?.severity).toBe(2);
  });

  it('allows pino inside packages/logger itself', async () => {
    const messages = await lint('packages/logger/src/inside.ts', RAW_PINO);
    expect(messages.find((m) => m.ruleId === 'no-restricted-imports')).toBeUndefined();
  });
});
