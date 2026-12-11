import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { scanPackage } from '../src/raw-colors.ts';

const currentDir = dirname(fileURLToPath(import.meta.url));
const defaultRoot = resolve(currentDir, '..');

const root = process.argv[2] ? resolve(process.argv[2]) : defaultRoot;

const findings = scanPackage(root);

if (findings.length > 0) {
  for (const f of findings) {
    console.log(`${f.file}:${f.line}: raw colour ${f.value}; use a token`);
  }
  process.exitCode = 1;
} else {
  console.log('no raw colour values outside the tokens file and the generated stylesheet');
}
