import { makeRoot, removeRoots } from '../testing';

const fs = require('node:fs');
const path = require('node:path');

const check = (root: string) => require('./surface').checkStorageSurface({ root });

const DRIVER = 'packages/storage/src/volume-driver.ts';
const SAVE = 'apps/api/src/uploads/save.ts';

const GOOD: Record<string, string> = {
  'packages/storage/package.json': '{"name":"@document-translator/storage","dependencies":{"@nestjs/storage":"1.0.0"}}',
  [DRIVER]: "import { LocalDisk } from '@nestjs/storage';\nexport const driver = () => new LocalDisk({ root: '/x' });\n",
  'packages/storage/src/index.ts': "export * from './volume-driver';\n",
  'apps/api/package.json': '{"name":"api","dependencies":{}}',
};

async function makeTree(files: Record<string, string>): Promise<string> {
  const root: string = await makeRoot();
  for (const [rel, text] of Object.entries(files)) {
    const target = path.join(root, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
  return root;
}

describe('review r1: every spelling of an fs module specifier outside the driver is reported', () => {
  afterAll(async () => {
    await removeRoots();
  });

  test.each([
    ['template literal require', 'const fs = require(`fs`);\nexport const save = () => fs;\n'],
    ['template literal dynamic import', 'export const save = () => import(`node:fs/promises`);\n'],
    ['hex escape in a require string', "const fs = require('f\\x73');\nexport const save = () => fs;\n"],
    ['unicode escape in an import', "import * as fs from 'node:f\\u0073';\nexport const save = () => fs;\n"],
    ['unicode escape in getBuiltinModule', "const fs = process.getBuiltinModule('f\\u{73}');\nexport const save = () => fs;\n"],
  ])('%s', async (_label: string, text: string) => {
    const report = await check(await makeTree({ ...GOOD, [SAVE]: text }));
    expect(report.failures).toContainEqual({ code: 'fs_outside_driver', file: SAVE });
  });
});
