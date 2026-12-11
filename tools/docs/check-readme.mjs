import { join } from 'node:path';
import {
  readText, decisionExists, parseBlocks, sectionOf, extractLinks, effectiveLines,
} from './lib.mjs';

function bare(target) {
  let result = target.trim().toLowerCase();
  while (result.startsWith('./')) result = result.slice(2);
  return result;
}

function findSection(blocks, heading) {
  const wanted = heading.toLowerCase();
  return blocks.findIndex((block) => block.type === 'heading' && block.level === 2 &&
    block.title.toLowerCase().includes(wanted));
}

function judgeSection(file, blocks, index, section, roles, errors) {
  const head = blocks[index];
  const body = sectionOf(blocks, index);
  const where = `${file}:${head.line}`;
  const size = body.reduce((sum, block) => sum + effectiveLines(block.text, roles.lineWidth), 0);
  if (size > roles.readme.maxSectionLines) {
    errors.push(`${where}: section "${head.title}" has ${size} lines, the limit is ${roles.readme.maxSectionLines}`);
  }
  const links = extractLinks(body.map((block) => block.text).join('\n'));
  if (!links.some((link) => bare(link.target) === bare(section.requiredLink))) {
    errors.push(`${where}: section "${head.title}" has no link to ${section.requiredLink}`);
  }
}

export function checkReadme(root, roles) {
  const { file, ticket, sections } = roles.readme;
  const errors = [];
  const notes = [];
  if (!decisionExists(root, ticket)) {
    notes.push(`${file} is not yet judged (${ticket} has not landed)`);
    return { errors, notes };
  }
  const text = readText(join(root, file));
  if (text === null) {
    errors.push(`${file}: missing`);
    return { errors, notes };
  }
  const blocks = parseBlocks(text);
  for (const section of sections) {
    const index = findSection(blocks, section.heading);
    if (index < 0) {
      errors.push(`${file}: no section on ${section.heading}`);
    } else {
      judgeSection(file, blocks, index, section, roles, errors);
    }
  }
  return { errors, notes };
}
