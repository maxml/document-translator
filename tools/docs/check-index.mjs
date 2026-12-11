import path from 'node:path';
import { decisionExists, exists, extractLinks, parseBlocks, readText, sectionOf } from './lib.mjs';

function resolveTarget(fromFile, target) {
  const joined = path.posix.join(path.posix.dirname(fromFile), target);
  return path.posix.normalize(joined).replace(/\/+$/, '');
}

function pendingTicket(roles, rel) {
  const entries = roles.index.pending;
  return entries.find(({ prefix }) => rel === prefix ||
    rel.startsWith(`${prefix}/`)) || null;
}

function existsOrPending(root, roles, rel) {
  if (exists(path.join(root, rel))) {
    return 'ok';
  }
  const entry = pendingTicket(roles, rel);
  if (entry && !decisionExists(root, entry.ticket)) {
    return { pending: entry.ticket };
  }
  return 'dead';
}

function sectionFor(blocks, title) {
  const index = blocks.findIndex((block) => block.type === 'heading' &&
    block.level === 2 && block.title.toLowerCase() === title.toLowerCase());
  return index < 0 ? null : sectionOf(blocks, index);
}

function normalized(line) {
  return line.trim().replace(/\s+/g, ' ');
}

export function checkIndex(root, roles) {
  const errors = [];
  const notes = [];
  const file = roles.index.file;
  const text = readText(path.join(root, file));
  if (text === null) {
    return { errors: [`${file}: missing`], notes };
  }
  const blocks = parseBlocks(text);
  for (const block of blocks) {
    if (block.type === 'paragraph' && block.lines > roles.index.maxParagraphLines) {
      errors.push(`${file}:${block.line}: paragraph of ${block.lines} lines; the index holds tables of a question and a link, a paragraph has at most ${roles.index.maxParagraphLines} lines`);
    }
    if (block.type === 'fence') {
      errors.push(`${file}:${block.line}: fenced command block; the index holds links, not commands`);
    }
  }
  const resolved = new Set();
  for (const link of extractLinks(text)) {
    const rel = resolveTarget(file, link.target);
    resolved.add(rel);
    const state = existsOrPending(root, roles, rel);
    if (state === 'dead') {
      errors.push(`${file}:${link.line}: dead link ${link.target}`);
    } else if (state !== 'ok') {
      notes.push(`${file}:${link.line}: ${rel} is pending (${state.pending} has not landed)`);
    }
  }
  for (const required of roles.index.requiredLinks) {
    if (!resolved.has(required)) {
      errors.push(`${file}: no link to ${required}`);
    }
  }
  const title = roles.index.sourceTableHeading;
  const section = sectionFor(blocks, title);
  if (!section || !section.some((block) => block.type === 'table')) {
    errors.push(`${file}: no section "${title}" with a table`);
  }
  for (const block of blocks) {
    if (block.type !== 'table') {
      continue;
    }
    block.rows.forEach((row, index) => {
      if (index > 1 && !row.includes('](')) {
        errors.push(`${file}:${block.line + index}: table row without a link`);
      }
    });
  }
  return { errors, notes };
}

function codePaths(block) {
  const paths = [];
  block.text.split('\n').forEach((line, index) => {
    for (const match of line.matchAll(/`([^`]+)`/g)) {
      const value = match[1];
      const extension = /\.[A-Za-z0-9]+$/.test(value);
      if (!/\s/.test(value) && !value.startsWith('http') &&
          !/[<*]/.test(value) && (value.includes('/') || extension)) {
        paths.push({ path: value, line: block.line + index });
      }
    }
  });
  return paths;
}

function routedPaths(section) {
  const paths = [];
  for (const block of section) {
    for (const link of extractLinks(block.text)) {
      if (link.target) {
        paths.push({ path: link.target, line: block.line + link.line - 1 });
      }
    }
    paths.push(...codePaths(block));
  }
  return paths;
}

function copiedRows(root, roles, rulesText) {
  const indexText = readText(path.join(root, roles.index.file));
  if (indexText === null) {
    return null;
  }
  const section = sectionFor(parseBlocks(indexText), roles.index.sourceTableHeading);
  const table = section?.find((block) => block.type === 'table');
  if (!table) {
    return null;
  }
  const lines = new Set(rulesText.split(/\r?\n/).map(normalized));
  let count = 0;
  table.rows.forEach((row, index) => {
    if (index !== 1 && lines.has(normalized(row))) {
      count += 1;
    }
  });
  return count;
}

export function checkRules(root, roles) {
  const errors = [];
  const notes = [];
  for (const rules of roles.rulesFiles) {
    const text = readText(path.join(root, rules));
    if (text === null) {
      errors.push(`${rules}: missing`);
      continue;
    }
    const links = extractLinks(text);
    if (!links.some((link) => resolveTarget(rules, link.target) === roles.routing.indexLink)) {
      errors.push(`${rules}: no link to ${roles.routing.indexLink}`);
    }
    const section = sectionFor(parseBlocks(text), roles.routing.heading);
    if (!section) {
      errors.push(`${rules}: no section "${roles.routing.heading}"`);
    } else {
      for (const routed of routedPaths(section)) {
        const rel = resolveTarget(rules, routed.path);
        const state = existsOrPending(root, roles, rel);
        if (state === 'dead') {
          errors.push(`${rules}:${routed.line}: routed path ${routed.path} does not exist`);
        } else if (state !== 'ok') {
          notes.push(`${rules}:${routed.line}: ${rel} is pending (${state.pending} has not landed)`);
        }
      }
    }
    const copied = copiedRows(root, roles, text);
    if (copied !== null && copied >= roles.routing.copiedRowLimit) {
      errors.push(`${rules}: copies ${copied} rows of the routing table of ${roles.index.file}; link to it instead of copying`);
    }
  }
  return { errors, notes };
}
