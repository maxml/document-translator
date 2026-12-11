import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { checkPairs } from '../src/contrast.ts';
import { tokens } from '../src/tokens/tokens.ts';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const metasOption = process.argv.indexOf('--metas');
const metasPath = metasOption === -1
  ? '../src/components/registry.ts'
  : process.argv[metasOption + 1];

if (metasPath === undefined) {
  console.error('Usage: node scripts/check-contrast.mjs [--metas <path to a .ts module>]');
  process.exit(1);
}

const { componentMetas } = await import(
  pathToFileURL(resolve(scriptDirectory, metasPath)).href
);

let failed = false;
let pairCount = 0;

for (const component of componentMetas) {
  if (component.pairs.length === 0) {
    console.log(`FAIL ${component.name}: declares no contrast pair`);
    failed = true;
    continue;
  }

  try {
    const results = checkPairs(component.pairs, tokens.color);
    for (const result of results) {
      const status = result.ok ? 'ok  ' : 'FAIL';
      console.log(
        `${status} ${component.name}: ${result.name} (${result.fg} on ${result.bg}) ${result.ratio.toFixed(2)}:1 (needs ${result.required}:1)`,
      );
      pairCount += 1;
      if (!result.ok) {
        failed = true;
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(`FAIL ${component.name}: ${message}`);
    failed = true;
  }
}

if (failed) {
  process.exitCode = 1;
} else {
  process.exitCode = 0;
  console.log(`ok   All contrast checks passed (${pairCount} pairs)`);
}
