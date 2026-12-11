import { assertDeadlines } from './assert';
import { loadDeadlines } from './index';

const KINDS = ['finalize', 'inspect-upload', 'transcript-fetch', 'chat-turn', 'unit', 'prepare', 'pdf-run'];

describe('the fenced transaction timeout follows the batch size', () => {
  it('is the overhead plus the rows times the allowance per row', () => {
    const seconds = (rows: number) => loadDeadlines({ FENCED_TX_ROWS: String(rows) }).fencedTransactionTimeoutS;
    expect(seconds(200)).toBe(10);
    expect(seconds(100)).toBe(8);
    expect(seconds(50)).toBe(7);
    expect(seconds(400)).toBe(14);
    expect(seconds(1)).toBeCloseTo(6.02, 10);
  });

  it('follows the other two base values it is derived from', () => {
    expect(loadDeadlines({ FENCED_TX_OVERHEAD_S: '8' }).fencedTransactionTimeoutS).toBe(12);
    expect(loadDeadlines({ FENCED_TX_PER_ROW_S: '0.04' }).fencedTransactionTimeoutS).toBe(14);
  });

  it('moves the prepare deadline with the batch size: 20,000 bytes in 100-row batches is 2 batches of 8', () => {
    expect(loadDeadlines({ FENCED_TX_ROWS: '100' }).prepareHandlerDeadlineTextS(20000)).toBe(120 + 2 * 8);
    expect(loadDeadlines({ FENCED_TX_ROWS: '100' }).prepareHandlerDeadlinePdfS).toBe(128);
  });
});

describe('a batch size that pushes the timeout plus the wait to the heartbeat is refused', () => {
  it('accepts the shipped 200 rows: 10 plus 4 is under 15', () => {
    expect(() => assertDeadlines(loadDeadlines({}), KINDS)).not.toThrow();
  });

  it('refuses double the batch size, naming the timeout and the heartbeat', () => {
    expect(() => assertDeadlines(loadDeadlines({ FENCED_TX_ROWS: '400' }), KINDS)).toThrow(
      'deadline relation fenced-wait-under-heartbeat violated: fencedTransactionTimeoutS + FENCED_TX_CONNECTION_WAIT_S (18) must be shorter than QUEUE_HEARTBEAT_INTERVAL_S (15)',
    );
  });

  it('refuses at the heartbeat itself and accepts one row below it', () => {
    // 6 + 250 * 0.02 + 4 = 15, not shorter than 15. 6 + 249 * 0.02 + 4 = 14.98.
    expect(() => assertDeadlines(loadDeadlines({ FENCED_TX_ROWS: '250' }), KINDS)).toThrow(/fenced-wait-under-heartbeat/);
    expect(() => assertDeadlines(loadDeadlines({ FENCED_TX_ROWS: '249' }), KINDS)).not.toThrow();
  });

  it('holds for every batch size the module accepts: the fenced relation refuses exactly the sizes from 250 to 1000', () => {
    // Small batches also break the text ceiling relation (many batches in one job); this test is about the fenced relation only,
    // which is checked before that one.
    const outcome = (rows: number): boolean => {
      try {
        assertDeadlines(loadDeadlines({ FENCED_TX_ROWS: String(rows) }), KINDS);
        return true;
      } catch (e) {
        return !/fenced-wait-under-heartbeat/.test(String(e));
      }
    };
    const accepted: number[] = [];
    for (let rows = 1; rows <= 1000; rows += 1) if (outcome(rows)) accepted.push(rows);
    expect(accepted[0]).toBe(1);
    expect(accepted[accepted.length - 1]).toBe(249);
    expect(accepted).toHaveLength(249);
  });
});
