import { generate as docs } from './docs.mjs';
import { generate as envExample } from './env-example.mjs';
import { generate as barrels } from './barrels.mjs';
import { generate as messages } from './messages.mjs';
import { isMain, runCli } from './lib.mjs';

const generators = [
  ['docs', docs],
  ['env-example', envExample],
  ['barrels', barrels],
  ['messages', messages],
];

export async function generate(root, options) {
  const errors = [];
  const owned = new Map();
  for (const [name, run] of generators) {
    try {
      const result = await run(root, options);
      for (const error of result.errors) errors.push(`${name}: ${error}`);
      for (const [path, text] of Object.entries(result.files)) {
        if (owned.has(path))
          errors.push(`${path} is produced by both ${owned.get(path).name} and ${name}`);
        else owned.set(path, { name, text });
      }
    } catch (error) {
      errors.push(`${name}: ${error?.message ?? error}`);
    }
  }
  const files = errors.length
    ? {}
    : Object.fromEntries([...owned].map(([path, { text }]) => [path, text]));
  return { files, errors };
}

if (isMain(import.meta.url)) process.exitCode = await runCli('all', generate);
