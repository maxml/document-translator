import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '../../../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

function envValue(name: string): string {
  const match = new RegExp(`^${name}=(.*)$`, 'm').exec(read('.env.example'));
  if (match === null) throw new Error(`${name} is not in .env.example`);
  return match[1]!;
}

// The container runs as UID 10001 with an unwritable root file system, so the configured store roots must be
// volumes (or directories) the image prepared. These checks bind .env.example, the compose fragments and the
// Dockerfiles together; the composition test (compose-intake.int.spec.ts) proves the roots open when they are writable.
describe.each([
  ['api', 'compose/api.yml', 'apps/api/Dockerfile'],
  ['worker', 'compose/worker.yml', 'apps/worker/Dockerfile'],
])('the %s container has its two file store roots', (_service, fragment, dockerfile) => {
  const uploadRoot = envValue('STORAGE_UPLOAD_ROOT');
  const resultRoot = envValue('STORAGE_RESULT_ROOT');

  test('the compose fragment mounts the uploaded and the produced files volumes at the configured roots', () => {
    const text = read(fragment);
    expect(text).toContain(`- uploaded_files:${uploadRoot}\n`);
    expect(text).toContain(`- produced_files:${resultRoot}\n`);
  });

  test('both volumes are declared once, in the volumes fragment', () => {
    const volumes = read('compose/volumes.yml');
    expect(volumes).toMatch(/^ {2}uploaded_files:/m);
    expect(volumes).toMatch(/^ {2}produced_files:/m);
  });

  test('the image creates the roots and gives them to the runtime user before it drops privileges', () => {
    const text = read(dockerfile);
    const prepare = text.indexOf(`mkdir -p ${uploadRoot} ${resultRoot}`);
    const own = text.indexOf('chown -R app:app /data');
    const user = text.indexOf('USER app:app');
    expect(prepare).toBeGreaterThan(-1);
    expect(own).toBeGreaterThan(prepare);
    expect(user).toBeGreaterThan(own);
    // the runtime user is the one the chown names, with a fixed UID
    expect(text).toContain('adduser -S -u 10001 -G app app');
  });
});

test('the roots of .env.example share one parent that the images prepare', () => {
  expect(envValue('STORAGE_UPLOAD_ROOT').startsWith('/data/')).toBe(true);
  expect(envValue('STORAGE_RESULT_ROOT').startsWith('/data/')).toBe(true);
});
