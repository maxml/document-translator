import { join } from 'node:path';
import { readText } from './lib.mjs';

function normalize(pattern) {
  let result = pattern.replace(/^\//, '');
  while (result.startsWith('**/')) result = result.slice(3);
  return result.replace(/\/$/, '').toLowerCase();
}

function parseGroups(text) {
  const groups = [];
  let comments = [];
  let patterns = [];
  let previous = '';
  const flush = () => {
    if (comments.length === 0 && patterns.length === 0) return;
    const heading = comments.length > 0 ? comments.join(' ').toLowerCase() : previous;
    groups.push({ heading, patterns });
    previous = heading;
    comments = [];
    patterns = [];
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '') flush();
    else if (line.startsWith('#')) comments.push(line.replace(/^#+\s*/, ''));
    else if (!line.startsWith('!')) patterns.push(line);
  }
  flush();
  return groups;
}

function patternsOf(groups, phrases) {
  return groups
    .filter((group) => phrases.some((phrase) => group.heading.includes(phrase)))
    .flatMap((group) => group.patterns);
}

function known(groups) {
  return new Set(groups.flatMap((group) => group.patterns).map(normalize));
}

export function checkIgnore(root, roles) {
  const { git, ai, secretHeadings, buildHeading } = roles.ignore;
  const errors = [];
  const texts = [git, ai].map((name) => readText(join(root, name)));
  [git, ai].forEach((name, i) => {
    if (texts[i] === null) errors.push(`${name}: missing`);
  });
  if (texts.some((text) => text === null)) return { errors, notes: [] };
  const gitGroups = parseGroups(texts[0]);
  const aiGroups = parseGroups(texts[1]);
  const aiKnown = known(aiGroups);
  const gitKnown = known(gitGroups);
  for (const pattern of patternsOf(gitGroups, [...secretHeadings, buildHeading])) {
    if (!aiKnown.has(normalize(pattern))) {
      errors.push(`${ai}: does not list ${pattern}, which ${git} lists as a secret or as build output`);
    }
  }
  for (const pattern of patternsOf(aiGroups, secretHeadings)) {
    if (!gitKnown.has(normalize(pattern))) {
      errors.push(`${git}: does not list ${pattern}, which ${ai} lists as a secret path`);
    }
  }
  return { errors, notes: [] };
}
