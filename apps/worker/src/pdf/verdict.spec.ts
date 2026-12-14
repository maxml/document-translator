import { judgePdfRun } from './verdict';

const SHARE = 0.2;
/** A run as the bridge leaves it: every pair was asked and answered; a retained string kept all or part of its source. */
function run(pairs: Array<[string, string]>, retained: string[] = []) {
  return { asked: new Set(pairs.map(([source]) => source)), sent: new Map(pairs), retained: new Set(retained) };
}
const clean = (total: number) => ({ result: true, lowConfidence: false, count: 0, total, answered: total, kept: [] });
const GERMAN: Array<[string, string]> = [
  ['Charge the battery', 'Laden Sie den Akku'],
  ['Wear a helmet', 'Tragen Sie einen Helm'],
  ['Check the brakes', 'Pruefen Sie die Bremsen'],
  ['Read the manual before the first ride', 'Lesen Sie das Handbuch vor der ersten Fahrt'],
  ['Keep the charger dry', 'Halten Sie das Ladegeraet trocken'],
  ['Stop when the light is red', 'Halten Sie an, wenn das Licht rot ist'],
];
const PARTLY = {
  source: 'Charge the pack at home. The fleet uses a spare charger every night. Keep it dry. Never open the sealed cover yourself.',
  answer: 'Laden Sie den Akku zu Hause. The fleet uses a spare charger every night. Halten Sie ihn trocken. Never open the sealed cover yourself.',
  // The lines as the file breaks them: one whole kept sentence, and one line that begins in a translated sentence.
  lines: ['The fleet uses a spare charger every night.', 'dry. Never open the sealed cover yourself.'],
};

describe('a run in which no string was asked', () => {
  test('is no result when the source text stands in the output', () => {
    expect(judgePdfRun(run([]), [['Charge the battery']], SHARE)).toMatchObject({ result: false });
  });
  test('is no result when nobody measured the output', () => {
    expect(judgePdfRun(run([]), undefined, SHARE)).toMatchObject({ result: false });
    expect(judgePdfRun(run([]), null, SHARE)).toMatchObject({ result: false });
  });
  test('is reported as a document of which nothing was translated when it holds nothing the engine would ask for', () => {
    // The one part is the document itself, which has no text to list.
    const nothing = { result: true, lowConfidence: true, count: 1, total: 1, answered: 0, kept: [] };
    expect(judgePdfRun(run([]), [], SHARE)).toEqual(nothing);
    expect(judgePdfRun(run([]), [['km/h']], SHARE)).toEqual(nothing);
  });
});

describe('a run in which some translator commands died before they recorded their call', () => {
  test('one lost string among many is counted, in the total too', () => {
    expect(judgePdfRun(run(GERMAN), [['Plug in the cable']], SHARE)).toEqual({ result: true, lowConfidence: false, count: 1, total: 7, answered: 6, kept: ['Plug in the cable'] });
  });
  test('a lost paragraph of three lines is one part, listed with the text of its lines', () => {
    const lines = ['The charger has a fan that turns on', 'when the pack is warm and turns off', 'when the pack is cold again'];
    expect(judgePdfRun(run(GERMAN), [lines], SHARE)).toMatchObject({ count: 1, total: 7, kept: [lines.join('\n')] });
  });
  test('a lost one-word heading is counted: it is not an unchanged answer, nobody answered it', () => {
    expect(judgePdfRun(run(GERMAN), [['Introduction']], SHARE)).toMatchObject({ count: 1, kept: ['Introduction'] });
  });
  test('a second occurrence that was lost is counted although the same text was answered once', () => {
    expect(judgePdfRun(run(GERMAN), [['Charge the battery']], SHARE)).toMatchObject({ count: 1, kept: ['Charge the battery'] });
  });
  test('above the share the result is of low confidence', () => {
    expect(judgePdfRun(run(GERMAN.slice(0, 2)), [['Plug in the cable']], SHARE)).toEqual({ result: true, lowConfidence: true, count: 1, total: 3, answered: 2, kept: ['Plug in the cable'] });
  });
  test('a run nobody measured is not vouched for: a warning, never a clean success, and its unmeasured part has no text', () => {
    expect(judgePdfRun(run(GERMAN), undefined, SHARE)).toEqual({ result: true, lowConfidence: true, count: 1, total: 7, answered: 6, kept: [] });
    expect(judgePdfRun(run(GERMAN), null, SHARE)).toMatchObject({ lowConfidence: true, count: 1, kept: [] });
  });
});

describe('text the bridge answered with its own words', () => {
  test('a translated document is a clean success, also when a name stands in both files', () => {
    const pairs: Array<[string, string]> = [...GERMAN, ['Quill', 'Quill'], ['Made by Stark Future in Spain', 'Hergestellt von Stark Future in Spanien']];
    expect(judgePdfRun(run(pairs), [['Quill'], ['Stark Future']], SHARE)).toEqual(clean(8));
  });
  test('a string translated sentence by sentence is one part, however many sentences it has', () => {
    const answer = 'Laden Sie den Akku zu Hause. Die Flotte nutzt jede Nacht ein Ersatzgeraet. Halten Sie ihn trocken. Oeffnen Sie nie den Deckel.';
    expect(judgePdfRun(run([[PARTLY.source, answer]]), [], SHARE)).toEqual(clean(1));
  });
  test('a refused paragraph broken into lines, with a formula and a hyphen, is counted once as the string it is', () => {
    const kept = 'where {v1} denotes the number of requests that the translation service answers';
    const lines = ['where x denotes the number of requests that the transla-', 'tion service answers'];
    expect(judgePdfRun(run([...GERMAN, [kept, kept]], [kept]), [lines], SHARE)).toEqual({ result: true, lowConfidence: false, count: 1, total: 7, answered: 7, kept: [kept] });
  });
  test('a paragraph with two kept sentences counts once, and its translated rest is a part of the total', () => {
    const partly = run([...GERMAN, [PARTLY.source, PARTLY.answer]], [PARTLY.source]);
    expect(judgePdfRun(partly, [PARTLY.lines], SHARE)).toEqual({ result: true, lowConfidence: false, count: 1, total: 8, answered: 8, kept: [PARTLY.source] });
    // A string that died beside it is a part of its own.
    expect(judgePdfRun(partly, [PARTLY.lines, ['Plug in the cable']], SHARE)).toMatchObject({ count: 2, total: 9, kept: [PARTLY.source, 'Plug in the cable'] });
  });
  test('a document of one paragraph that was partly kept does not read as one in which nothing was translated', () => {
    expect(judgePdfRun(run([[PARTLY.source, PARTLY.answer]], [PARTLY.source]), [PARTLY.lines], SHARE)).toEqual({ result: true, lowConfidence: true, count: 1, total: 2, answered: 2, kept: [PARTLY.source] });
  });
  test('short strings that all came back unchanged are reported, and numbers beside them do not hide that nothing was translated', () => {
    const same = ['Safety notes', 'Charge battery', 'Check brakes', '12.50 / 340'];
    expect(judgePdfRun(run(same.map((text) => [text, text])), same.map((text) => [text]), SHARE)).toEqual({
      result: true, lowConfidence: true, count: 3, total: 3, answered: 3, kept: ['Safety notes', 'Charge battery', 'Check brakes'],
    });
  });
  test('a document that is one name is right as it is', () => {
    expect(judgePdfRun(run([['Quill', 'Quill']]), [['Quill']], SHARE)).toEqual(clean(1));
  });
});

/** The property the web page and MCP rely on, over every mix of outcomes a small document can have. */
test('the count never exceeds the total, and equals it exactly when nothing was translated', () => {
  const texts = ['Charge the battery at home tonight', 'Wear a helmet on every single ride', 'Quill'];
  const outcomes = ['translated', 'unchanged', 'refused', 'partly', 'lost'] as const;
  let equal = 0;
  for (const a of outcomes) for (const b of outcomes) for (const c of outcomes) for (const measured of [true, false]) {
    const pairs: Array<[string, string]> = [];
    const retained: string[] = [];
    const kept: string[][] = [];
    let translated = false;
    [a, b, c].forEach((outcome, at) => {
      const text = texts[at]!;
      if (outcome === 'translated' || outcome === 'partly') translated = true;
      if (outcome === 'lost') { kept.push([text]); return; }
      pairs.push([text, outcome === 'translated' ? `Ganz anderer Wortlaut ${'abc'[at]}` : outcome === 'partly' ? `${text} Ganz anders` : text]);
      if (outcome === 'refused' || outcome === 'partly') retained.push(text);
      if (outcome !== 'translated') kept.push([text]);
    });
    const verdict = judgePdfRun(run(pairs, retained), measured ? kept : null, SHARE);
    if (!verdict.result) { expect(pairs).toHaveLength(0); continue; }
    expect(verdict.count).toBeLessThanOrEqual(verdict.total);
    // The count is the list: every kept part is listed with its text, but the one part a run nobody measured has.
    expect(verdict.count).toBe(verdict.kept.length + (measured ? 0 : 1));
    expect({ a, b, c, measured, equal: verdict.count === verdict.total }).toEqual({ a, b, c, measured, equal: !translated });
    if (!translated) equal++;
  }
  expect(equal).toBeGreaterThan(0);
});
