import path from 'node:path';
import { decisionExists, effectiveLines, exists, extractLinks, parseBlocks, readText, sectionOf } from './lib.mjs';

function resolveTarget(fromFile, target) {
  const joined = path.posix.join(path.posix.dirname(fromFile), target);
  return path.posix.normalize(joined).replace(/\/+$/, '');
}

function pendingTicket(roles, rel) {
  const entry = roles.index.pending.find(({ prefix }) => (
    rel === prefix || rel.startsWith(`${prefix}/`)
  ));
  return entry ?? null;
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

function findSection(blocks, title) {
  return blocks.findIndex((block) => block.type === 'heading' &&
    block.level === 2 && block.title.toLowerCase() === title.toLowerCase());
}

function checkIndexBlocks(blocks, roles, file, errors) {
  for (const block of blocks) {
    if (block.type === 'paragraph') {
      const lines = effectiveLines(block.text, roles.lineWidth);
      if (lines > roles.index.maxParagraphLines) {
        errors.push(`${file}:${block.line}: paragraph of ${lines} lines; the index holds tables of a question and a link, a paragraph has at most ${roles.index.maxParagraphLines} lines`);
      }
    } else if (block.type === 'fence') {
      errors.push(`${file}:${block.line}: fenced command block; the index holds links, not commands`);
    }
  }
}

function checkIndexTables(blocks, file, errors) {
  for (const block of blocks) {
    if (block.type !== 'table') continue;
    block.rows.slice(2).forEach((row, index) => {
      if (!row.includes('](')) {
        errors.push(`${file}:${block.line + index + 2}: table row without a link`);
      }
    });
  }
}

export function checkIndex(root, roles) {
  const errors = [];
  const notes = [];
  const file = roles.index.file;
  const text = readText(path.join(root, file));
  if (text === null) return { errors: [`${file}: missing`], notes };
  const blocks = parseBlocks(text);
  checkIndexBlocks(blocks, roles, file, errors);
  const links = extractLinks(text);
  const resolved = new Set();
  for (const { line, target } of links) {
    const rel = resolveTarget(file, target);
    resolved.add(rel);
    const result = existsOrPending(root, roles, rel);
    if (result === 'dead') {
      errors.push(`${file}:${line}: dead link ${target}`);
    } else if (result !== 'ok') {
      notes.push(`${file}:${line}: ${rel} is pending (${result.pending} has not landed)`);
    }
  }
  for (const required of roles.index.requiredLinks) {
    if (!resolved.has(required)) {
      errors.push(`${file}: no link to ${required}`);
    }
  }
  const source = findSection(blocks, roles.index.sourceTableHeading);
  const hasTable = source !== -1 && sectionOf(blocks, source).some((block) => block.type === 'table');
  if (!hasTable) {
    errors.push(`${file}: no section "${roles.index.sourceTableHeading}" with a table`);
  }
  checkIndexTables(blocks, file, errors);
  return { errors, notes };
}

function isRoutedCode(value) {
  return value !== '' && !/\s/.test(value) && !value.startsWith('http') && !/[<*]/.test(value) && (value.includes('/') || /\.[a-z0-9]+$/i.test(value));
}

function routedPaths(section) {
  const paths = [];
  for (const block of section) {
    for (const link of extractLinks(block.text)) {
      if (link.target !== '') {
        paths.push({ target: link.target, line: block.line + link.line - 1 });
      }
    }
  }
  for (const block of section) {
    block.text.split('\n').forEach((text, index) => {
      for (const match of text.matchAll(/(?<!`)`([^`]+)`(?!`)/g)) {
        if (isRoutedCode(match[1])) {
          paths.push({ target: match[1], line: block.line + index });
        }
      }
    });
  }
  return paths;
}

function checkRoutedPaths(root, roles, rules, section, errors, notes) {
  for (const { target, line } of routedPaths(section)) {
    const rel = resolveTarget(rules, target);
    const result = existsOrPending(root, roles, rel);
    if (result === 'dead') {
      errors.push(`${rules}:${line}: routed path ${target} does not exist`);
    } else if (result !== 'ok') {
      notes.push(`${rules}:${line}: ${rel} is pending (${result.pending} has not landed)`);
    }
  }
}

function normalizeRow(text) {
  return text.trim().replace(/\s+/g, ' ').replace(/\]\([^)]*\)/g, ']()');
}

function countCopiedRows(root, roles, rulesText) {
  const text = readText(path.join(root, roles.index.file));
  if (text === null) return null;
  const blocks = parseBlocks(text);
  const source = findSection(blocks, roles.index.sourceTableHeading);
  const table = source === -1 ? null : sectionOf(blocks, source).find((block) => block.type === 'table');
  if (!table) return null;
  const lines = new Set(rulesText.split('\n').map(normalizeRow));
  return table.rows.filter((row, index) => (
    index !== 1 && lines.has(normalizeRow(row))
  )).length;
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
    const blocks = parseBlocks(text);
    const links = extractLinks(text);
    if (!links.some(({ target }) => resolveTarget(rules, target) === roles.routing.indexLink)) {
      errors.push(`${rules}: no link to ${roles.routing.indexLink}`);
    }
    const section = findSection(blocks, roles.routing.heading);
    if (section === -1) {
      errors.push(`${rules}: no section "${roles.routing.heading}"`);
    } else {
      checkRoutedPaths(root, roles, rules, sectionOf(blocks, section), errors, notes);
    }
    const copied = countCopiedRows(root, roles, text);
    if (copied !== null && copied >= roles.routing.copiedRowLimit) {
      errors.push(`${rules}: copies ${copied} rows of the routing table of ${roles.index.file}; link to it instead of copying`);
    }
  }
  return { errors, notes };
}
