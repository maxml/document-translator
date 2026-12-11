#!/usr/bin/env node
// Turn the event log of the logging translator into one {src, out, t} record per answered call.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { mergeRecords } from './report-identity.mjs';

export function eventsToRecords(events) {
  return mergeRecords(events)
    .filter((c) => typeof c.out === 'string')
    .map((c) => ({ src: c.src, out: c.out, t: c.start }));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lines = process.argv.slice(2).flatMap((f) => readFileSync(f, 'utf8').split('\n').filter(Boolean));
  for (const r of eventsToRecords(lines.map((l) => JSON.parse(l)))) console.log(JSON.stringify(r));
}
