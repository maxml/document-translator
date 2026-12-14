import { newRun } from './registry';
import { notSentReport } from './not-sent';

const run = () => newRun({ held: { itemId: 'i', retryCount: 0 } as never, jobId: 'job', source: 'en', target: 'uk' });

describe('the report of the flagged strings that never reached the model', () => {
  it('is zero for a run in which every flagged string reached the model', () => {
    expect(notSentReport(run())).toEqual({ count: 0, reasons: {} });
  });

  it('counts each text once, by reason, and the reasons add up to the count', () => {
    const r = run();
    r.notSent.set('a', 'slots_busy');
    r.notSent.set('b', 'slots_busy');
    r.notSent.set('c', 'run_budget');
    r.notSent.set('a', 'slots_busy');
    const report = notSentReport(r);
    expect(report).toEqual({ count: 3, reasons: { slots_busy: 2, run_budget: 1 } });
    expect(Object.values(report.reasons).reduce((a, b) => a + b, 0)).toBe(report.count);
  });
});
