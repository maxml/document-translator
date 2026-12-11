import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

export function trackText(vtt) {
  const lines = vtt.split(/\r?\n/);
  const blank = lines.findIndex((l) => l.trim() === '');
  const kept = [];
  for (const raw of blank < 0 ? [] : lines.slice(blank + 1)) {
    if (raw.includes('-->') || /^\s*\d+\s*$/.test(raw)) continue;
    const line = raw.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    if (line && line !== kept.at(-1)) kept.push(line);
  }
  return kept.join(' ');
}

export function punctuationRate(text) {
  const words = text.split(/\s+/).filter(Boolean).length;
  const alnum = /[\p{L}\p{N}]/u;
  let marks = 0, sentenceEnds = 0;
  for (const m of text.matchAll(/[.,;:!?…]/g)) {
    if (alnum.test(text[m.index - 1] ?? '') && alnum.test(text[m.index + 1] ?? '')) continue;
    marks++;
    if (/[.!?…]/.test(m[0])) sentenceEnds++;
  }
  const marksPer100Words = words ? (marks * 100) / words : 0;
  return { words, marks, sentenceEnds, marksPer100Words };
}

function vttFiles(arg) {
  if (!statSync(arg).isDirectory()) return [arg];
  return readdirSync(arg).filter((n) => n.endsWith('.vtt')).sort().map((n) => join(arg, n));
}

const self = process.argv[1] && new URL(resolve(process.argv[1]).replaceAll('\\', '/').replace(/^(?!\/)/, '/'), 'file:///').href;
if (import.meta.url === self) {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error('Usage: node punctuation-rate.mjs <file.vtt|dir> ...');
    process.exit(2);
  }
  for (const file of args.flatMap(vttFiles)) {
    const r = punctuationRate(trackText(readFileSync(file, 'utf8')));
    console.log([basename(file), r.words, r.marks, r.sentenceEnds, r.marksPer100Words.toFixed(1)].join('  '));
  }
}
