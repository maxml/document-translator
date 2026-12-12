import { judgeUnchanged } from './index';

const same = (...texts: string[]) => texts.map((text) => ({ source: text, result: text }));
const done = (...pairs: Array<[string, string]>) => pairs.map(([source, result]) => ({ source, result }));

describe('a document that came back largely unchanged', () => {
  test('short headings, list items and cells, none long enough for the per-string rule, are reported together', () => {
    const verdict = judgeUnchanged(same('Safety notes', 'Charge battery', 'Check brakes', 'Wear helmet'));
    expect(verdict).toEqual({ largelyUnchanged: true, share: 1, unchanged: [0, 1, 2, 3] });
  });

  test('one-word pieces are reported too, whatever their length', () => {
    expect(judgeUnchanged(same('Brakes', 'Battery', 'Tyres')).largelyUnchanged).toBe(true);
  });

  test('a document of one short phrase is reported: it has a word that is no name', () => {
    expect(judgeUnchanged(same('Charge battery')).largelyUnchanged).toBe(true);
  });

  test('half of the letters is enough, and a change of case or punctuation is no translation', () => {
    const pieces = [...done(['Wear helmet', 'Helm tragen']), ...done(['Check brake', 'check brake.'])];
    expect(judgeUnchanged(pieces)).toMatchObject({ largelyUnchanged: true, unchanged: [1] });
  });
});

describe('the known price: a right document that is reported, because nothing here tells it from an untranslated one', () => {
  test('a list that is mostly names', () => {
    const pieces = [...same('Varg', 'Sevilla', 'Anna Keller', 'Jonas Weber'), ...done(['Team', 'Mannschaft'])];
    expect(judgeUnchanged(pieces).largelyUnchanged).toBe(true);
  });
  test('a bilingual document whose other half was in the target language already', () => {
    const pieces = [
      ...done(['Charge the battery', 'Laden Sie den Akku'], ['Wear a helmet', 'Tragen Sie einen Helm']),
      ...same('Laden Sie den Akku', 'Tragen Sie einen Helm'),
    ];
    expect(judgeUnchanged(pieces).largelyUnchanged).toBe(true);
  });
});

describe('what is right to come back unchanged raises no alarm', () => {
  test.each([['Quill'], ['Stark Future'], ['kubernetes'], ['42'], ['`npm run build`'], ['https://example.com/a'], ['MAX_RUNS_2']])(
    'a document whose only piece is %s',
    (text) => {
      expect(judgeUnchanged(same(text)).largelyUnchanged).toBe(false);
    },
  );

  test('a name repeated on every page is one name', () => {
    expect(judgeUnchanged(same('Stark Future', 'Stark Future', 'Stark Future')).largelyUnchanged).toBe(false);
  });

  test('brand words with an inner capital are never counted as text to translate', () => {
    expect(judgeUnchanged(same('GitHub', 'OpenAI', 'LibreTranslate'))).toEqual({ largelyUnchanged: false, share: 0, unchanged: [] });
  });

  test('a near language: terms that are the same in German stay below the share of a translated document', () => {
    const verdict = judgeUnchanged([
      ...same('System', 'Motor', 'Problem', 'Software'),
      ...done(
        ['The motor stops when the battery is empty.', 'Der Motor stoppt, wenn die Batterie leer ist.'],
        ['Charge it before the first ride.', 'Laden Sie sie vor der ersten Fahrt auf.'],
      ),
    ]);
    expect(verdict.largelyUnchanged).toBe(false);
    expect(verdict.unchanged).toEqual([0, 1, 2, 3]);
  });

  test('a table of numbers with translated headings and a few names is not reported', () => {
    const verdict = judgeUnchanged([
      ...same('Varg', 'Sevilla', '12.5', '340', '2026-01-04', '98 %', '7'),
      ...done(['Delivered motorcycles', 'Ausgelieferte Motorraeder'], ['Quarter', 'Quartal'], ['Average range', 'Mittlere Reichweite']),
    ]);
    expect(verdict.largelyUnchanged).toBe(false);
  });

  test('a document with no words has nothing unchanged', () => {
    expect(judgeUnchanged(same('1', '2.5', '---'))).toEqual({ largelyUnchanged: false, share: 0, unchanged: [] });
    expect(judgeUnchanged([])).toEqual({ largelyUnchanged: false, share: 0, unchanged: [] });
  });
});
