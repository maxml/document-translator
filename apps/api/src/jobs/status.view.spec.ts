import { statusView } from './status.view';
import type { IntakeStatus } from './intake.port';

const base: IntakeStatus = {
  state: 'running', errorCode: null, improvedBlocks: 0, lowConfidence: false, lowConfidenceCount: 0, keptStrings: null, flaggedNotSent: null, units: [],
  strings: { asked: 0, answered: 0 }, lastEvent: null, sourceLanguage: 'en', sourceLanguageOrigin: 'user',
};

describe('the status of a job without units (a PDF job)', () => {
  it('shows the strings answered of the strings asked so far, and no percentage while it runs', () => {
    const view = statusView('j', { ...base, strings: { asked: 16, answered: 11 } });
    expect(view).toMatchObject({ percent: null, units: { done: 11, dead: 0, total: 16 } });
  });

  it('shows nothing before the engine has asked anything', () => {
    expect(statusView('j', base)).toMatchObject({ percent: null, units: { done: 0, dead: 0, total: 0 } });
  });

  it('shows which strings were kept in the source language, with their text, and how many past the cap are not listed', () => {
    const keptStrings = { items: [{ text: 'Workers take 10 minutes per job on average.', truncated: false }], omitted: 2 };
    const view = statusView('j', { ...base, state: 'succeeded', lowConfidenceCount: 3, keptStrings });
    expect(view).toMatchObject({ low_confidence_count: 3, kept_strings: keptStrings });
    expect(statusView('j', base).kept_strings).toBeNull();
  });

  it('says how many flagged strings the model never saw and why, and null for a job without the count', () => {
    const flaggedNotSent = { count: 39, reasons: { slots_busy: 38, run_budget: 1 } };
    expect(statusView('j', { ...base, state: 'succeeded', flaggedNotSent }).flagged_not_sent).toEqual(flaggedNotSent);
    expect(statusView('j', base).flagged_not_sent).toBeNull();
  });

  it('a job that failed for lack of space carries the storage_full code, for a job with units and for one without', () => {
    expect(statusView('j', { ...base, state: 'failed', errorCode: 'storage_full', units: [{ state: 'done', count: 3 }] })).toMatchObject({ state: 'failed', error_code: 'storage_full' });
    expect(statusView('j', { ...base, state: 'failed', errorCode: 'storage_full' })).toMatchObject({ state: 'failed', error_code: 'storage_full' });
  });

  it('shows 100 once it has succeeded', () => {
    expect(statusView('j', { ...base, state: 'succeeded', strings: { asked: 16, answered: 16 } })).toMatchObject({ percent: 100, units: { done: 16, total: 16 } });
  });

  it('leaves a job with units as it was: the units count, the strings are ignored', () => {
    const view = statusView('j', { ...base, units: [{ state: 'done', count: 3, failureCount: 0, deliveryCount: 3, deadReasons: [], textSources: [] }, { state: 'pending', count: 1, failureCount: 0, deliveryCount: 0, deadReasons: [], textSources: [] }], strings: { asked: 99, answered: 99 } });
    expect(view).toMatchObject({ percent: 75, units: { done: 3, dead: 0, total: 4 } });
  });
});
