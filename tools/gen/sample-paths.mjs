import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { listFiles } from './lib.mjs';

export function validateSamplePaths(root) {
  const errors = [];
  for (const file of listFiles(root, 'docs/sample-paths')) {
    const base = file.split('/').pop();
    const prefix = `${file}: `;
    if (!/^DT-\d+\.json$/.test(base)) {
      errors.push(`${prefix}the name must be DT-<number>.json`);
      continue;
    }
    let data;
    try {
      data = JSON.parse(readFileSync(join(root, file), 'utf8'));
    } catch {
      errors.push(`${prefix}not valid JSON`);
      continue;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      errors.push(`${prefix}must be an object`);
      continue;
    }
    for (const key of Object.keys(data)) {
      if (key !== 'ticket' && key !== 'description' && key !== 'paths') {
        errors.push(`${prefix}unknown key "${key}"`);
      }
    }
    if (Object.hasOwn(data, 'description') && typeof data.description !== 'string') {
      errors.push(`${prefix}"description" must be a string`);
    }
    if (Object.hasOwn(data, 'ticket') && data.ticket !== base.slice(0, -5)) {
      errors.push(`${prefix}"ticket" must be ${base.slice(0, -5)}`);
    }
    if (!Array.isArray(data.paths) || data.paths.length === 0) {
      errors.push(`${prefix}"paths" must be a non-empty array`);
    } else {
      for (const entry of data.paths) {
        if (typeof entry !== 'string') {
          errors.push(`${prefix}each "paths" entry must be a string`);
          continue;
        }
        if (
          !entry ||
          entry.startsWith('/') ||
          entry.includes('~') ||
          entry.includes('\\') ||
          entry.split('/').includes('..')
        ) {
          errors.push(`${prefix}bad path "${entry}"`);
          continue;
        }
        let stat;
        try {
          stat = statSync(join(root, entry));
        } catch {}
        if (entry.endsWith('/')) {
          if (!stat?.isDirectory()) {
            errors.push(`${prefix}directory "${entry}" does not exist`);
          }
        } else if (stat?.isDirectory()) {
          errors.push(`${prefix}directory "${entry}" must end with a slash`);
        } else if (!stat?.isFile()) {
          errors.push(`${prefix}file "${entry}" does not exist`);
        }
      }
    }
  }
  return errors;
}
