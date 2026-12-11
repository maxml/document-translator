import { join } from 'node:path';
import { decisionExists, extractLinks, parseBlocks, readText, sectionOf } from './lib.mjs';

export function checkReadme(root, roles) {
  const errors = [];
  const notes = [];
  const config = roles.readme;
  if (!decisionExists(root, config.ticket)) {
    notes.push(`${config.file} is not yet judged (${config.ticket} has not landed)`);
    return { errors, notes };
  }
  const text = readText(join(root, config.file));
  if (text === null) {
    errors.push(`${config.file}: missing`);
    return { errors, notes };
  }
  const blocks = parseBlocks(text);
  for (const sectionConfig of config.sections) {
    const needle = sectionConfig.heading.toLowerCase();
    let index = -1;
    for (let i = 0; i < blocks.length; i += 1) {
      const block = blocks[i];
      if (block.type === 'heading' && block.level === 2 && block.title.toLowerCase().includes(needle)) {
        index = i;
        break;
      }
    }
    if (index === -1) {
      errors.push(`${config.file}: no section on ${sectionConfig.heading}`);
      continue;
    }
    const heading = blocks[index];
    const section = sectionOf(blocks, index);
    const count = section.reduce((sum, block) => sum + block.lines, 0);
    if (count > config.maxSectionLines) {
      errors.push(`${config.file}:${heading.line}: section "${heading.title}" has ${count} lines, the limit is ${config.maxSectionLines}`);
    }
    const sectionText = section.map((block) => block.text).join('\n');
    const links = extractLinks(sectionText);
    const hasLink = links.some((link) => {
      const target = link.target.startsWith('./') ? link.target.slice(2) : link.target;
      return target.toLowerCase() === sectionConfig.requiredLink.toLowerCase();
    });
    if (!hasLink) {
      errors.push(`${config.file}:${heading.line}: section "${heading.title}" has no link to ${sectionConfig.requiredLink}`);
    }
  }
  return { errors, notes };
}
