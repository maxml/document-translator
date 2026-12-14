import { parseArgs, toolConfig, isMain } from './lib.mjs';
import { checkMemory } from './check-memory.mjs';
import { checkIndex, checkRules } from './check-index.mjs';
import { checkReadme } from './check-readme.mjs';
import { checkIgnore } from './check-ignore.mjs';

export async function main(argv) {
  const parsed = parseArgs(argv, ['--memory', '--index', '--readme', '--ignore-files']);
  if (parsed === null) {
    console.error('usage: node tools/docs/check.mjs [--root <dir>] [--memory] [--index] [--readme] [--ignore-files]');
    return 2;
  }

  let roles;
  try {
    roles = toolConfig('roles.json');
  } catch (error) {
    console.error(`check: ${error.message}`);
    return 2;
  }

  const checks = [
    { flag: '--memory', name: 'memory', run: checkMemory },
    { flag: '--index', name: 'index', run: checkIndex },
    { flag: '--index', name: 'rules', run: checkRules },
    { flag: '--readme', name: 'readme', run: checkReadme },
    { flag: '--ignore-files', name: 'ignore-files', run: checkIgnore },
  ];
  const hasFlags = ['--memory', '--index', '--readme', '--ignore-files']
    .some((flag) => parsed.flags.has(flag));
  const selectedChecks = checks.filter((check) => !hasFlags || parsed.flags.has(check.flag));
  const errors = [];
  const notes = [];

  for (const check of selectedChecks) {
    try {
      const result = check.run(parsed.root, roles);
      errors.push(...result.errors);
      notes.push(...result.notes);
    } catch (error) {
      errors.push(`${check.name}: ${error.message}`);
    }
  }

  for (const note of notes) console.log(`check: ${note}`);
  for (const error of errors) console.error(`check: ${error}`);
  if (errors.length > 0) {
    console.error(`check: ${errors.length} finding(s)`);
    return 1;
  }

  console.log(`check: ok (${selectedChecks.map((check) => check.name).join(', ')})`);
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
