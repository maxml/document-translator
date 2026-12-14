import { join } from 'node:path';
import { readText, parseBlocks } from './lib.mjs';

const TASK_ITEM = /^\s*(?:[-*]|\d+\.)\s+\[[ xX]\]/;
const DATED_LINE = /^\s*(?:(?:[-*]|\d+\.)\s+)?\d{4}-\d{2}-\d{2}/;
const DURABLE = 'a memory file holds durable facts';

function wordRegExp(word) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const edge = '[\\p{L}\\p{N}_]';
  return new RegExp(`(?<!${edge})${escaped}(?!${edge})`, 'iu');
}

function checkSections(path, blocks, titles, errors) {
  let pos = 0;
  for (const title of titles) {
    const wanted = title.trim().toLowerCase();
    const found = blocks.findIndex((block, i) => i >= pos && block.type === 'heading' &&
      block.level === 2 && block.title.trim().toLowerCase() === wanted);
    if (found < 0) {
      errors.push(`${path}: missing section "${title}"`);
    } else {
      pos = found + 1;
    }
  }
}

function checkLines(path, text, words, errors) {
  const patterns = words.map((word) => [word, wordRegExp(word)]);
  text.split('\n').forEach((line, i) => {
    const where = `${path}:${i + 1}`;
    if (TASK_ITEM.test(line)) {
      errors.push(`${where}: task list item (${DURABLE}, no work list)`);
    }
    if (DATED_LINE.test(line)) {
      errors.push(`${where}: dated log line (${DURABLE}, no log)`);
    }
    for (const [word, pattern] of patterns) {
      if (pattern.test(line)) {
        errors.push(`${where}: status word "${word}" (${DURABLE}, no status and no work in progress)`);
      }
    }
  });
}

export function checkMemory(root, roles) {
  const errors = [];
  const architecture = roles.architectureFile.replaceAll('\\', '/');
  for (const file of roles.memoryFiles) {
    const path = file.replaceAll('\\', '/');
    const text = readText(join(root, file));
    if (text === null || text.trim() === '') {
      errors.push(`${path}: missing or empty`);
      continue;
    }
    const blocks = parseBlocks(text);
    const first = blocks[0];
    if (!first || first.type !== 'heading' || first.level !== 1) {
      errors.push(`${path}: must start with a level-1 heading`);
    }
    if (path === architecture) {
      checkSections(path, blocks, roles.architectureHeadings, errors);
    }
    checkLines(path, text, roles.statusWords, errors);
  }
  return { errors, notes: [] };
}
