import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_FREE_FLOOR_BYTES, DEFAULT_FREE_FLOOR_PERCENT } from './floor';

// Hostile review of PR #40: compose/api.yml and compose/worker.yml load .env.example through env_file, so in the
// shipped stack the floor comes from .env.example, not from the slice's local value. It must equal the declared default.
test('.env.example carries the declared default floor (what the Docker stack actually runs with)', () => {
  const text = fs.readFileSync(path.resolve(__dirname, '../../../.env.example'), 'utf8');
  const value = (name: string) => new RegExp(`^${name}=(.*)$`, 'm').exec(text)?.[1];
  expect(value('STORAGE_FREE_FLOOR_BYTES')).toBe(String(DEFAULT_FREE_FLOOR_BYTES));
  expect(value('STORAGE_FREE_FLOOR_PERCENT')).toBe(String(DEFAULT_FREE_FLOOR_PERCENT));
});
