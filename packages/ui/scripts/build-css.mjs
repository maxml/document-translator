import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderStylesheet } from '../src/tokens/stylesheet.ts';

const outputPath = fileURLToPath(new URL('../src/styles.css', import.meta.url));
const stylesheet = renderStylesheet();

if (process.argv.includes('--check')) {
  let current;
  try {
    current = readFileSync(outputPath, 'utf8');
  } catch {
    current = undefined;
  }

  if (current === stylesheet) {
    console.log('src/styles.css is up to date');
  } else {
    console.error('src/styles.css is stale: run pnpm nx run ui:build-css');
    process.exitCode = 1;
  }
} else {
  writeFileSync(outputPath, stylesheet);
  console.log('wrote src/styles.css');
}
