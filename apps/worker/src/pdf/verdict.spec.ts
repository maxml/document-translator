import { judgePdfRun } from './verdict';

const SHARE = 0.2;
/** A run as the bridge leaves it: every pair was asked and answered; a retained string was answered with its source. */
function run(pairs: Array<[string, string]>, retained: string[] = []) {
  return { asked: new Set(pairs.map(([source]) => source)), answers: new Map(pairs), retained: new Set(retained) };
}
const GERMAN: Array<[string, string]> = [
  ['Charge the battery', 'Laden Sie den Akku'],
  ['Wear a helmet', 'Tragen Sie einen Helm'],
  ['Check the brakes', 'Pruefen Sie die Bremsen'],
  ['Read the manual before the first ride', 'Lesen Sie das Handbuch vor der ersten Fahrt'],
  ['Keep the charger dry', 'Halten Sie das Ladegeraet trocken'],
  ['Stop when the light is red', 'Halten Sie an, wenn das Licht rot ist'],
];

describe('a run in which no string was asked', () => {
  test('is no result when the source text stands in the output', () => {
    expect(judgePdfRun(run([]), ['Charge the battery'], SHARE)).toMatchObject({ result: false });
  });
  test('is no result when nobody measured the output', () => {
    expect(judgePdfRun(run([]), undefined, SHARE)).toMatchObject({ result: false });
    expect(judgePdfRun(run([]), null, SHARE)).toMatchObject({ result: false });
  });
  test('is reported, and not retried for ever, when the document holds nothing the engine would ask for', () => {
    expect(judgePdfRun(run([]), [], SHARE)).toEqual({ result: true, lowConfidence: true, count: 1 });
    expect(judgePdfRun(run([]), ['km/h'], SHARE)).toEqual({ result: true, lowConfidence: true, count: 1 });
  });
});

describe('a run in which some translator commands died before they recorded their call', () => {
  test('one lost string among many is counted', () => {
    expect(judgePdfRun(run(GERMAN), ['Plug in the cable'], SHARE)).toEqual({ result: true, lowConfidence: false, count: 1 });
  });
  test('a lost one-word heading is counted: it is not an unchanged answer, nobody answered it', () => {
    expect(judgePdfRun(run(GERMAN), ['Introduction'], SHARE)).toMatchObject({ count: 1 });
  });
  test('a second occurrence that was lost is counted although the same text was answered once', () => {
    expect(judgePdfRun(run(GERMAN), ['Charge the battery'], SHARE)).toMatchObject({ count: 1 });
  });
  test('above the share the result is of low confidence', () => {
    expect(judgePdfRun(run(GERMAN.slice(0, 2)), ['Plug in the cable'], SHARE)).toEqual({ result: true, lowConfidence: true, count: 1 });
  });
  test('a run nobody measured is not vouched for', () => {
    expect(judgePdfRun(run(GERMAN), undefined, SHARE)).toEqual({ result: true, lowConfidence: true, count: 1 });
  });
});

describe('text the bridge answered with its own words', () => {
  test('a translated document is a clean success, also when a name stands in both files', () => {
    const pairs: Array<[string, string]> = [...GERMAN, ['Quill', 'Quill'], ['Made by Stark Future in Spain', 'Hergestellt von Stark Future in Spanien']];
    expect(judgePdfRun(run(pairs), ['Quill', 'Stark Future'], SHARE)).toEqual({ result: true, lowConfidence: false, count: 0 });
  });
  test('a refused paragraph broken into lines, with a formula and a hyphen, is counted once as the string it is', () => {
    const kept = 'where {v1} denotes the number of requests that the translation service answers';
    const lines = ['where x denotes the number of requests that the transla-', 'tion service answers'];
    expect(judgePdfRun(run([...GERMAN, [kept, kept]], [kept]), lines, SHARE)).toEqual({ result: true, lowConfidence: false, count: 1 });
  });
  test('short strings that all came back unchanged are reported', () => {
    const same = ['Safety notes', 'Charge battery', 'Check brakes'];
    expect(judgePdfRun(run(same.map((text) => [text, text])), same, SHARE)).toEqual({ result: true, lowConfidence: true, count: 3 });
  });
  test('a document that is one name is right as it is', () => {
    expect(judgePdfRun(run([['Quill', 'Quill']]), ['Quill'], SHARE)).toEqual({ result: true, lowConfidence: false, count: 0 });
  });
});
