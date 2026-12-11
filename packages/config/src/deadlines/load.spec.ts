import { readSlice } from '../slices/slice';
import { deadlinesSlice } from '../slices/deadlines';
import { loadDeadlines } from './index';

const NAMES = Object.keys(deadlinesSlice);
const RETRIES = ['ENGINE_RETRIES', 'PROVIDER_RETRIES', 'TRANSCRIPT_FETCH_RETRIES'];
const INTEGERS = [
  'FENCED_TX_ROWS',
  'TURN_CAP_PER_BLOCK',
  'FLAGGED_BLOCKS_PER_UNIT',
  'PAGE_CEILING',
  'TEXT_FILE_CEILING_BYTES',
  'PREPARE_BYTES_PER_UNIT',
];
const SECONDS = NAMES.filter((n) => !RETRIES.includes(n) && !INTEGERS.includes(n));

function refusal(name: string, raw: string): string {
  try {
    readSlice(deadlinesSlice, { [name]: raw });
  } catch (e) {
    return (e as Error).message;
  }
  return 'NOT REFUSED';
}

describe('a negative, a zero and a non-numeric value are each refused with the variable named', () => {
  it('knows 46 variables, and each is of exactly one kind', () => {
    expect(NAMES).toHaveLength(46);
    expect(SECONDS).toHaveLength(37);
    expect(new Set([...SECONDS, ...RETRIES, ...INTEGERS]).size).toBe(46);
  });

  it('refuses a negative number for every variable, naming it', () => {
    for (const name of NAMES) {
      const message = refusal(name, '-1');
      expect({ name, refused: message !== 'NOT REFUSED' }).toEqual({ name, refused: true });
      expect({ name, named: new RegExp(`\\b${name}\\b`).test(message) }).toEqual({ name, named: true });
    }
  });

  it('refuses a zero for every duration and every count of rows, pages, turns and bytes, naming it', () => {
    for (const name of [...SECONDS, ...INTEGERS]) {
      const message = refusal(name, '0');
      expect({ name, refused: message !== 'NOT REFUSED' }).toEqual({ name, refused: true });
      expect({ name, named: new RegExp(`\\b${name}\\b`).test(message) }).toEqual({ name, named: true });
    }
  });

  it('refuses the heartbeat interval at zero', () => {
    expect(refusal('QUEUE_HEARTBEAT_INTERVAL_S', '0')).toMatch(/\bQUEUE_HEARTBEAT_INTERVAL_S\b/);
  });

  it('accepts zero retries, because no retry is a real choice', () => {
    for (const name of RETRIES) {
      expect(readSlice(deadlinesSlice, { [name]: '0' })[name as keyof typeof deadlinesSlice]).toBe(0);
    }
  });

  it('refuses a value of the wrong unit or shape for every variable, naming it', () => {
    for (const name of NAMES) {
      for (const raw of ['abc', '170kB', '60s', '1e3', '0x10', 'NaN', 'Infinity', ' ', '1,5', '--1']) {
        const message = refusal(name, raw);
        expect({ name, raw, refused: message !== 'NOT REFUSED' }).toEqual({ name, raw, refused: true });
        expect({ name, raw, named: new RegExp(`\\b${name}\\b`).test(message) }).toEqual({ name, raw, named: true });
      }
    }
  });

  it('refuses a fraction for every count and every integer value, and accepts one for a duration', () => {
    for (const name of [...RETRIES, ...INTEGERS]) {
      expect({ name, refused: refusal(name, '1.5') !== 'NOT REFUSED' }).toEqual({ name, refused: true });
    }
    for (const name of SECONDS) {
      expect(readSlice(deadlinesSlice, { [name]: '1.5' })[name as keyof typeof deadlinesSlice]).toBe(1.5);
    }
  });

  it('refuses the whole load, not only the slice, when one value is bad', () => {
    expect(() => loadDeadlines({ QUEUE_HEARTBEAT_INTERVAL_S: '0' })).toThrow(/QUEUE_HEARTBEAT_INTERVAL_S/);
    expect(() => loadDeadlines({ TEXT_FILE_CEILING_BYTES: '170kB' })).toThrow(/TEXT_FILE_CEILING_BYTES/);
    expect(() => loadDeadlines({ UPLOAD_LEASE_S: '-60' })).toThrow(/UPLOAD_LEASE_S/);
  });

  it('loads a set of valid overrides, and an empty variable falls back to the shipped value', () => {
    const d = loadDeadlines({ QUEUE_EXPIRY_S: '90', ENGINE_RETRIES: '0', PROVIDER_TIMEOUT_S: '', UPLOAD_LEASE_S: ' 75 ' });
    expect(d.base.QUEUE_EXPIRY_S).toBe(90);
    expect(d.base.ENGINE_RETRIES).toBe(0);
    expect(d.engineCallS).toBe(35);
    expect(d.base.PROVIDER_TIMEOUT_S).toBe(60);
    expect(d.base.UPLOAD_LEASE_S).toBe(75);
  });
});
