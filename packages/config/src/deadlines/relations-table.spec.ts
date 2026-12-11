import { assertDeadlines, listRelations } from './assert';
import { FIXED_HANDLER_KINDS, HANDLER_KINDS } from './derive';
import { loadDeadlines } from './index';

// The ticket: two handler deadlines grow with the document (`pdf-run` and `prepare`); every other kind has a fixed one,
// and every fixed handler deadline must be longer than one fenced transaction timeout plus the connection wait.
const FIXED = ['finalize', 'inspect-upload', 'transcript-fetch', 'chat-turn', 'unit'];
const GROWING = ['prepare', 'pdf-run'];

describe('the kinds of the module come from one table, so a kind cannot be left out of one place', () => {
  const d = loadDeadlines({});

  it('lists the fixed kinds the ticket names, unit included, and the two growing kinds', () => {
    expect([...FIXED_HANDLER_KINDS]).toEqual(FIXED);
    expect([...HANDLER_KINDS].sort()).toEqual([...FIXED, ...GROWING].sort());
  });

  it('gives every fixed kind a fixed handler deadline in the object, and nothing else', () => {
    expect(Object.keys(d.fixedHandlerDeadlineS).sort()).toEqual([...FIXED].sort());
    expect(d.fixedHandlerDeadlineS.unit).toBe(3200);
  });

  it('checks the fenced wait against the handler deadline of every fixed kind, one relation each', () => {
    const named = listRelations(d)
      .filter((r) => r.id === 'fixed-handlers-over-fenced-wait')
      .map((r) => r.right.name);
    expect(named.sort()).toEqual(FIXED.map((kind) => `handler deadline of ${kind}`).sort());
  });

  it('knows a handler deadline for exactly the kinds of the table', () => {
    for (const kind of [...FIXED, ...GROWING]) expect({ kind, has: d.hasHandlerDeadline(kind) }).toEqual({ kind, has: true });
    expect(d.hasHandlerDeadline('other')).toBe(false);
  });
});

describe('the batch sizes the module accepts at the shipped values', () => {
  const KINDS = [...FIXED, ...GROWING];
  it('are exactly 71 to 249 rows: below, the text ceiling job passes the maximum; above, the fenced wait reaches the heartbeat', () => {
    const accepted: number[] = [];
    for (let rows = 1; rows <= 1000; rows += 1) {
      try {
        assertDeadlines(loadDeadlines({ FENCED_TX_ROWS: String(rows) }), KINDS);
        accepted.push(rows);
      } catch {
        // refused
      }
    }
    expect(accepted[0]).toBe(71);
    expect(accepted[accepted.length - 1]).toBe(249);
    expect(accepted).toHaveLength(179);
  });
});

describe('the fenced transaction timeout is the exact number of the rule for every plausible allowance', () => {
  it('equals the decimal the rule gives, for rows 1 to 400 and per-row allowances of 0.01 to 0.15', () => {
    const wrong: string[] = [];
    for (let rows = 1; rows <= 400; rows += 1) {
      for (let hundredths = 1; hundredths <= 15; hundredths += 1) {
        const d = loadDeadlines({ FENCED_TX_ROWS: String(rows), FENCED_TX_PER_ROW_S: (hundredths / 100).toFixed(2) });
        // Integer arithmetic: (600 + rows * hundredths) / 100 is the double nearest the decimal of the rule.
        const exact = (600 + rows * hundredths) / 100;
        if (d.fencedTransactionTimeoutS !== exact) wrong.push(`${rows} rows at 0.${String(hundredths).padStart(2, '0')}: ${d.fencedTransactionTimeoutS} not ${exact}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('passes the exact timeout on to the prepare deadline: 120 plus 25 batches of 7.4 seconds is 305', () => {
    const d = loadDeadlines({ FENCED_TX_ROWS: '70', FENCED_TX_PER_ROW_S: '0.02' });
    // 6 + 70 * 0.02 = 7.4; units 1700, batches ceil(1700 / 70) = 25; 120 + 25 * 7.4 = 305.
    expect(d.fencedTransactionTimeoutS).toBe(7.4);
    expect(d.prepareHandlerDeadlineTextS(170000)).toBe(305);
  });
});
