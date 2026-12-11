import { join, relative, sep } from 'node:path';
import { parseBlocks, readText } from './lib.mjs';

function repoPath(root, file) {
  return relative(root, file).split(sep).join('/');
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function checkMemory(root, roles) {
  const errors = [];
  for (const file of roles.memoryFiles) {
    const abs = join(root, file);
    const text = readText(abs);
    const shown = repoPath(root, abs);
    if (text === null || !text.trim()) {
      errors.push(`${shown}: missing or empty`);
      continue;
    }
    for (const [index, line] of text.split(/\r?\n/).entries()) {
      for (const word of roles.statusWords) {
        const expression = new RegExp(`\\b${escapeRegExp(word)}\\b`, 'i');
        if (expression.test(line)) {
          errors.push(`${shown}:${index + 1}: status word "${word}" (a memory file holds durable facts, no status and no work in progress)`);
        }
      }
    }
    const blocks = parseBlocks(text);
    if (blocks[0]?.type !== 'heading' || blocks[0].level !== 1) {
      errors.push(`${shown}: must start with a level-1 heading`);
    }
    if (abs === join(root, roles.architectureFile)) {
      let cursor = -1;
      for (const title of roles.architectureHeadings) {
        let found = -1;
        for (let i = cursor + 1; i < blocks.length; i += 1) {
          if (blocks[i].type === 'heading' && blocks[i].level === 2 && blocks[i].title.toLowerCase() === title.toLowerCase()) {
            found = i;
            break;
          }
        }
        if (found === -1) {
          errors.push(`${shown}: missing section "${title}"`);
          continue;
        }
        cursor = found;
      }
    }
  }
  return { errors, notes: [] };
}
