import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '../../..');
const DIR = 'packages/shared-types/src/errors';
const FRAGMENT = `${DIR}/provider.messages.json`;
const BARREL = `${DIR}/generated/catalogue.ts`;
const CODES = [
  'provider_unavailable',
  'provider_timeout',
  'provider_quota',
  'provider_invalid_request',
  'provider_refused',
  'provider_not_configured',
  'provider_aborted',
  'stage_not_allowed',
  'invalid_config',
];
const sorted = (xs: string[]): string[] => [...xs].sort();
const readJson = (rel: string): any => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const load = (rel: string): any => require(path.join(ROOT, rel));

describe('provider error catalogue', () => {
  it('the provider catalogue holds exactly the nine codes with a status each', () => {
    const { providerErrors } = load(`${DIR}/provider.ts`);
    expect(sorted(Object.keys(providerErrors))).toEqual(sorted(CODES));
    for (const code of CODES) {
      const entry = providerErrors[code];
      expect(Object.keys(entry)).toEqual(['status']);
      expect(Number.isInteger(entry.status)).toBe(true);
      expect(entry.status).toBeGreaterThanOrEqual(400);
      expect(entry.status).toBeLessThanOrEqual(599);
    }
  });

  it('every provider code has a message and a next step and nothing else', () => {
    const fragment = readJson(FRAGMENT);
    expect(sorted(Object.keys(fragment))).toEqual(sorted(CODES));
    for (const code of CODES) {
      const entry = fragment[code];
      expect(sorted(Object.keys(entry))).toEqual(['message', 'next_step']);
      for (const text of [entry.message, entry.next_step]) {
        expect(typeof text).toBe('string');
        expect(text.length).toBeGreaterThanOrEqual(20);
        expect(text).not.toContain('\u2014');
        expect(text).not.toContain('**');
      }
      expect(entry.message.endsWith('.')).toBe(true);
    }
    const messages = CODES.map((code) => fragment[code].message);
    expect(new Set(messages).size).toBe(CODES.length);
  });

  it('the generated message table lists every provider code from its fragment', () => {
    const fragment = readJson(FRAGMENT);
    const table = readJson('docs/design/messages.json').codes;
    for (const code of CODES) {
      expect(table[code]).toBeDefined();
      expect(table[code].origin).toBe('fragment');
      expect(table[code].source).toBe(FRAGMENT);
      expect(table[code].message).toBe(fragment[code].message);
      expect(table[code].next_step).toBe(fragment[code].next_step);
    }
    const fromFragment = Object.keys(table).filter((key) => table[key].source === FRAGMENT);
    expect(sorted(fromFragment)).toEqual(sorted(CODES));
  });

  it('the generated barrel lists the provider catalogue', () => {
    const text = fs.readFileSync(path.join(ROOT, BARREL), 'utf8');
    expect(text).toContain("id: 'provider'");
    expect(text).toContain(`path: '${DIR}/provider.ts'`);
    const { errorCatalogue } = load(BARREL);
    expect(Array.isArray(errorCatalogue)).toBe(true);
    const entry = errorCatalogue.find((e: any) => e.id === 'provider');
    expect(entry).toBeDefined();
    expect(entry.module.providerErrors).toBeDefined();
  });

  it('a code is declared in one catalogue only', () => {
    const { errorCatalogue } = load(BARREL);
    const owners: Record<string, string[]> = {};
    for (const entry of errorCatalogue) {
      const keys = new Set<string>();
      for (const value of Object.values(entry.module)) {
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          Object.keys(value).forEach((key) => keys.add(key));
        }
      }
      for (const key of keys) {
        (owners[key] ??= []).push(entry.id);
      }
    }
    const duplicated = Object.entries(owners).filter(([, ids]) => ids.length > 1);
    expect(duplicated).toEqual([]);
    const { providerErrors } = load(`${DIR}/provider.ts`);
    expect(Object.keys(providerErrors)).not.toContain('budget_exceeded');
  });

  it('the gateway error codes and the result classes are all in the catalogue', () => {
    const { providerErrors } = load(`${DIR}/provider.ts`);
    const classes = CODES.slice(0, 7);
    const gatewayCodes = ['stage_not_allowed', 'invalid_config'];
    for (const code of [...classes, ...gatewayCodes]) {
      expect(Object.keys(providerErrors)).toContain(code);
    }
    const { GatewayError } = require('./index');
    expect(typeof GatewayError).toBe('function');
    const error = new GatewayError('invalid_config', 'x');
    expect(error.code).toBe('invalid_config');
    expect(error.name).toBe('GatewayError');
    expect(error).toBeInstanceOf(Error);
  });
});
