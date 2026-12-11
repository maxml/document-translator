import { assertDeadlines } from './assert';
import { buildDeadlines, HANDLER_KINDS } from './derive';
import { loadDeadlines } from './index';
import { readSlice } from '../slices/slice';
import { deadlinesSlice } from '../slices/deadlines';

const KINDS = [...HANDLER_KINDS];

describe('every base duration sits on one grid, a nanosecond, and a value off the grid cannot be built', () => {
  it('refuses a duration with more than nine decimals, naming the variable and the value', () => {
    for (const [name, raw] of [
      ['TEXT_JOB_MAX_DEADLINE_S', '7109.0000000001'],
      ['QUEUE_EXPIRY_S', '60.1234567891'],
      ['FENCED_TX_PER_ROW_S', '0.0200000000001'],
    ] as const) {
      let message = 'NOT REFUSED';
      try {
        readSlice(deadlinesSlice, { [name]: raw });
      } catch (e) {
        message = (e as Error).message;
      }
      expect({ name, namesVariable: message.includes(name), namesValue: message.includes(raw) }).toEqual({
        name,
        namesVariable: true,
        namesValue: true,
      });
    }
  });

  it('accepts a duration of nine decimals', () => {
    expect(readSlice(deadlinesSlice, { QUEUE_EXPIRY_S: '60.123456789' }).QUEUE_EXPIRY_S).toBe(60.123456789);
  });

  it('refuses a duration too large for exact integer nanoseconds (above 9,000,000 seconds), naming the variable', () => {
    expect(() => readSlice(deadlinesSlice, { TEXT_JOB_MAX_DEADLINE_S: '9000001' })).toThrow(/TEXT_JOB_MAX_DEADLINE_S/);
    expect(() => readSlice(deadlinesSlice, { TEXT_JOB_MAX_DEADLINE_S: '9000000' })).not.toThrow();
  });

  it('gives a derived duration exactly, with no rounding to a microsecond', () => {
    // 6 + 200 * 0.020000004 = 10.0000008 in exact decimal arithmetic (a microsecond rounding would give 10.000001).
    const d = loadDeadlines({ FENCED_TX_PER_ROW_S: '0.020000004' });
    expect(d.fencedTransactionTimeoutS).toBe(10.0000008);
  });
});

describe('a kind in one table of the module and missing from another is refused by assertDeadlines itself', () => {
  const d = loadDeadlines({});

  it('lists the kinds the module really holds a deadline for, equal to the kind table', () => {
    expect([...d.handlerKinds].sort()).toEqual([...HANDLER_KINDS].sort());
  });

  it('refuses a kind of the table that has no deadline behind it', () => {
    for (const kind of HANDLER_KINDS) {
      const tampered = { ...d, handlerKinds: d.handlerKinds.filter((k) => k !== kind) };
      expect(() => assertDeadlines(tampered, KINDS)).toThrow(
        `deadline relation kinds-have-handler-deadline violated: item kind ${kind} has no handler deadline`,
      );
    }
  });

  it('refuses a deadline that no kind of the table names', () => {
    const tampered = { ...d, handlerKinds: [...d.handlerKinds, 'translate'] };
    expect(() => assertDeadlines(tampered, KINDS)).toThrow(/kinds-have-handler-deadline violated: .*translate/);
  });

  it('answers hasHandlerDeadline from the deadlines it holds, not from the list of names', () => {
    expect(d.hasHandlerDeadline('unit')).toBe(true);
    expect(d.hasHandlerDeadline('translate')).toBe(false);
    expect(buildDeadlines(loadDeadlines({}).base).hasHandlerDeadline('pdf-run')).toBe(true);
  });
});
