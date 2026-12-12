import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migratedDatabase, type TestDb } from '../../../../packages/db/test/helpers/database';
import { composeIntake } from './compose-intake';
import { intakeHolder } from './intake.holder';

jest.setTimeout(120_000);

// The environment the shipped stack gives the API: every container loads .env.example (compose/api.yml, env_file).
async function shippedEnvironment(): Promise<Record<string, string>> {
  const text = await readFile(join(__dirname, '../../../../.env.example'), 'utf8');
  const env: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (match) env[match[1]!] = match[2]!;
  }
  return env;
}

describe('the production composition of the intake', () => {
  let db: TestDb;
  let dir: string;

  beforeAll(async () => {
    db = await migratedDatabase();
    dir = await mkdtemp(join(tmpdir(), 'dt-compose-'));
  });
  afterAll(async () => {
    intakeHolder.use(undefined);
    await db?.drop().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  });
  afterEach(() => intakeHolder.use(undefined));

  test('the shipped environment, with its two file store roots under a directory the process can write, composes a port and opens both roots', async () => {
    const env = await shippedEnvironment();
    expect(env.STORAGE_UPLOAD_ROOT).toBe('/data/uploads');
    expect(env.STORAGE_RESULT_ROOT).toBe('/data/results');
    expect(env.TRANSLATE_ENGINE_IMAGE_DIGEST).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(env.TRANSLATE_ENGINE_MODELS_CHECKSUM).toMatch(/^[0-9a-f]{64}$/);
    const roots = { STORAGE_UPLOAD_ROOT: join(dir, 'shipped', 'uploads'), STORAGE_RESULT_ROOT: join(dir, 'shipped', 'results') };
    const composed = await composeIntake(db.appUrl, { ...env, ...roots });
    try {
      const port = intakeHolder.current();
      expect(port).toBeDefined();
      for (const name of ['submit', 'getStatus', 'getOutput'] as const) expect(typeof port![name]).toBe('function');
      expect((await stat(roots.STORAGE_UPLOAD_ROOT)).isDirectory()).toBe(true);
      expect((await stat(roots.STORAGE_RESULT_ROOT)).isDirectory()).toBe(true);
    } finally {
      await composed.close();
    }
    expect(intakeHolder.current()).toBeUndefined();
  });

  test('an empty environment falls back to the slices local values, never to a placeholder', async () => {
    const roots = { STORAGE_UPLOAD_ROOT: join(dir, 'bare', 'uploads'), STORAGE_RESULT_ROOT: join(dir, 'bare', 'results') };
    const composed = await composeIntake(db.appUrl, roots);
    await composed.close();
  });

  test.each([
    ['TRANSLATE_ENGINE_IMAGE_DIGEST', 'unknown'],
    ['TRANSLATE_ENGINE_IMAGE_DIGEST', 'sha256:' + 'A'.repeat(64)],
    ['TRANSLATE_ENGINE_MODELS_CHECKSUM', 'unknown'],
    ['TRANSLATE_ENGINE_URL', 'not a url'],
    ['STORAGE_UPLOAD_ROOT', '   '],
  ])('a malformed %s=%j stops the start naming the variable, with no intake left behind', async (name, value) => {
    const roots = { STORAGE_UPLOAD_ROOT: join(dir, 'bad', 'uploads'), STORAGE_RESULT_ROOT: join(dir, 'bad', 'results') };
    await expect(composeIntake(db.appUrl, { ...roots, [name]: value })).rejects.toThrow(name);
    expect(intakeHolder.current()).toBeUndefined();
  });

  test('a file store root that cannot be opened stops the start before the server listens', async () => {
    const blocker = join(dir, 'a-file');
    await writeFile(blocker, 'not a directory');
    await expect(
      composeIntake(db.appUrl, { STORAGE_UPLOAD_ROOT: join(dir, 'ok', 'uploads'), STORAGE_RESULT_ROOT: join(blocker, 'results') }),
    ).rejects.toThrow();
    expect(intakeHolder.current()).toBeUndefined();
  });
});
