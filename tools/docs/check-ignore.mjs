import { join } from 'node:path';
import { readText } from './lib.mjs';

function parseGroups(text) {
  const groups = [];
  let heading = [];
  let patterns = [];
  const flush = () => {
    if (heading.length || patterns.length) {
      groups.push({ heading: heading.join(' ').toLowerCase(), patterns });
    }
    heading = [];
    patterns = [];
  };
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) {
      flush();
      continue;
    }
    if (line.startsWith('#')) {
      heading.push(line.toLowerCase());
    } else if (!line.startsWith('!')) {
      patterns.push(line.trim());
    }
  }
  flush();
  return groups;
}

function normalizePattern(pattern) {
  let normalized = pattern;
  if (normalized.startsWith('/')) normalized = normalized.slice(1);
  while (normalized.startsWith('**/')) normalized = normalized.slice(3);
  if (normalized.endsWith('/')) normalized = normalized.slice(0, -1);
  return normalized;
}

export function checkIgnore(root, roles) {
  const errors = [];
  const ignore = roles.ignore;
  const gitText = readText(join(root, ignore.git));
  const aiText = readText(join(root, ignore.ai));
  if (gitText === null) errors.push(`${ignore.git}: missing`);
  if (aiText === null) errors.push(`${ignore.ai}: missing`);
  if (gitText === null || aiText === null) return { errors, notes: [] };

  const gitGroups = parseGroups(gitText);
  const aiGroups = parseGroups(aiText);
  const secret = ignore.secretHeading.toLowerCase();
  const build = ignore.buildHeading.toLowerCase();
  const aiPatterns = new Set(aiGroups.flatMap((group) => group.patterns).map((pattern) => normalizePattern(pattern).toLowerCase()));
  const gitPatterns = new Set(gitGroups.flatMap((group) => group.patterns).map((pattern) => normalizePattern(pattern).toLowerCase()));
  for (const group of gitGroups) {
    if (!group.heading.includes(secret) && !group.heading.includes(build)) continue;
    for (const pattern of group.patterns) {
      if (!aiPatterns.has(normalizePattern(pattern).toLowerCase())) {
        errors.push(`${ignore.ai}: does not list ${pattern}, which ${ignore.git} lists as a secret or as build output`);
      }
    }
  }
  for (const group of aiGroups) {
    if (!group.heading.includes(secret)) continue;
    for (const pattern of group.patterns) {
      if (!gitPatterns.has(normalizePattern(pattern).toLowerCase())) {
        errors.push(`${ignore.git}: does not list ${pattern}, which ${ignore.ai} lists as a secret path`);
      }
    }
  }
  return { errors, notes: [] };
}
