// The checks the PDF scenario applies to a translated document. They start nothing, so they run without a stack.
import {
  cyrillicLetters, cyrillicShare, emailsOf, languageNamesIn, missingEmails, missingNumbers, normalizeNumbers, numbersOf, untranslatedLines,
  keptCoversStayed, shareWithAllowance, untranslatedSentences,
} from './support/pdf-checks';

describe('numbers are compared as numbers, not as spellings', () => {
  it('reads a decimal comma and a decimal point as one number', () => {
    expect(normalizeNumbers('4,5 секунди')).toBe('4.5 секунди');
    expect(missingNumbers('below 4.5 seconds', 'менше 4,5 секунди')).toEqual([]);
  });

  it('reads a space, a no-break space and a comma as the same thousands separator', () => {
    expect(missingNumbers('100,000 jobs', '100 000 завдань')).toEqual([]);
    expect(missingNumbers('100,000 jobs', '100 000 завдань')).toEqual([]);
    expect(missingNumbers('1,250,000 jobs', '1 250 000 завдань')).toEqual([]);
    expect(numbersOf('1,250,000')).toEqual(['1250000']);
  });

  it('reports a number the translation lost, and a number it changed', () => {
    expect(missingNumbers('The 10 minutes and 5 kept', 'хвилин і kept')).toEqual(['10', '5']);
    expect(missingNumbers('4.5 seconds', '4,6 секунди')).toEqual(['4.5']);
    expect(missingNumbers('100,000 jobs', '100 завдань')).toEqual(['100000']);
  });

  it('does not take a number inside a longer one for the shorter number', () => {
    // 10 is lost even though 100 and 1000 are there.
    expect(missingNumbers('10 jobs', '100 завдань, 1000 хвилин')).toEqual(['10']);
  });
});

describe('e-mail addresses', () => {
  it('finds an address and compares without case', () => {
    expect(emailsOf('Mara Quill mara.quill@example.org\nGoogle')).toEqual(['mara.quill@example.org']);
    expect(missingEmails('a mara.quill@example.org', 'Мара Quill Mara.Quill@example.org')).toEqual([]);
  });

  it('reports an address that was translated or dropped', () => {
    expect(missingEmails('mara.quill@example.org', 'мара.квіл@example.org')).toEqual(['mara.quill@example.org']);
    expect(missingEmails('mara.quill@example.org', 'без адреси')).toEqual(['mara.quill@example.org']);
  });
});

describe('the language of the result', () => {
  it('counts Cyrillic letters only', () => {
    expect(cyrillicLetters('Привіт, world 123 їжак')).toBe(10);
    expect(cyrillicLetters('English only')).toBe(0);
  });

  it('measures the share of Cyrillic among the letters, without addresses and unchanged names', () => {
    const translated = 'Квартальний звіт про чергу завдань Mara Quill mara.quill@example.org';
    expect(cyrillicShare(translated, ['Mara Quill'])).toBe(1);
    expect(cyrillicShare(translated)).toBeLessThan(1);
    // Mostly English with a few translated words: far under 0.97, although it has well over 20 Cyrillic letters.
    const mostlyEnglish = `Звіт про чергу ${'The queue holds jobs until a worker is free. '.repeat(20)}`;
    expect(cyrillicLetters(mostlyEnglish)).toBeGreaterThanOrEqual(10);
    expect(cyrillicShare(mostlyEnglish)).toBeLessThan(0.1);
    expect(cyrillicShare('1,250,000 4.5')).toBe(0);
  });

  it('counts the different language names, in English and in Ukrainian', () => {
    expect(languageNamesIn('Звіт про чергу завдань за квартал')).toBe(0);
    expect(languageNamesIn('English, Ukrainian, German')).toBe(3);
    expect(languageNamesIn('англійська, українська, німецька, English')).toBe(3);
  });

  it('finds the source lines the translation still holds in the source language', () => {
    const source = 'Quarterly Queue Report\nMara Quill\nThe queue holds jobs until a worker is free.';
    expect(untranslatedLines(source, 'Квартальний звіт\nMara Quill\nЧерга тримає завдання.')).toEqual([]);
    expect(untranslatedLines(source, 'Квартальний звіт\nThe queue holds jobs   until a worker is free.')).toEqual([
      'The queue holds jobs until a worker is free.',
    ]);
  });

  it('finds a kept sentence the engine laid out again, once however often the translation holds it', () => {
    // The source wraps the sentence over two lines; the result wraps it elsewhere and drops the space at its wrap.
    const source = 'The mean delay is short.\nIn 95% of the runs the delay stayed below 4.5\nseconds.\nMara Quill';
    const relaid = 'Середня затримка коротка.\nIn 95%of the runs the delay\nstayed below 4.5 seconds.\nMara Quill';
    expect(untranslatedLines(source, relaid)).toEqual([]);
    expect(untranslatedSentences(source, relaid)).toEqual(['In 95% of the runs the delay stayed below 4.5 seconds.']);
    const twice = `${relaid}\nДругий розділ. In 95% of the runs the delay stayed below 4.5 seconds.`;
    expect(untranslatedSentences(source, twice)).toHaveLength(1);
    expect(untranslatedSentences(source, 'Середня затримка коротка. У 95% запусків затримка була нижче 4,5 секунди.')).toEqual([]);
  });
});

// The share bound of the PDF scenario (e2e/pdf.e2e.spec.ts, "is really translated") is the function the scenario calls.
// The allowance must stand for the strings the API reports as kept, not for any source sentence that happens to be in
// the result: otherwise a translation that silently failed passes as soon as one string is reported.
function scenarioShareBound(sourceText: string, resultText: string, kept: number): number {
  return shareWithAllowance(sourceText, resultText, kept, ['Mara Quill', 'Google Research']);
}

describe('the share bound excuses only English the API reports as kept', () => {
  const source = [
    'Quarterly Queue Report',
    'This report lists how the job queue behaved in the last quarter. The queue holds jobs until a',
    'worker is free. Workers take 10 minutes per job on average. In 95% of the runs the delay stayed',
    'below 4.5 seconds. The checkpoints were written at 10-minute intervals. Each run started from an',
    'empty queue and a cold cache.',
  ].join('\n');
  const englishBody = 'This report lists how the job queue behaved in the last quarter. The queue holds jobs until a worker is free. Workers take 10 minutes per job on average. In 95% of the runs the delay stayed below 4.5 seconds. The checkpoints were written at 10-minute intervals. Each run started from an empty queue and a cold cache.';

  it('a result the engine left wholly in English fails the bound when the API reports one string kept', () => {
    // The engine lays the English out again; nothing was translated, one string was reported.
    const relaid = `Quarterly Queue Report\n${englishBody.replace(/ (?=The |Workers |In 95|Each )/g, '\n').replace('take 10', 'take10')}`;
    expect(scenarioShareBound(source, relaid, 1)).toBeLessThan(MIN_SHARE);
  });

  it('a result half left in English fails the bound when the API reports one string kept', () => {
    const half = [
      'Квартальний звіт',
      'Цей звіт показує, як черга завдань поводилася в останньому кварталі. Черга тримає завдання, доки',
      'працівник не звільниться. Працівники витрачають у середньому 10 хвилин на завдання.',
      'In 95% of the runs the delay stayed below 4.5 seconds. The checkpoints were written at',
      '10-minute intervals. Each run started from an empty queue and a cold cache.',
    ].join('\n');
    expect(scenarioShareBound(source, half, 1)).toBeLessThan(MIN_SHARE);
  });

  it('never counts a letter of the result twice: the allowance holds at most the Latin letters the result has', () => {
    // A heading without a full stop joins the first sentence, and that sentence also stands alone later in the source.
    const withHeading = 'Queue Report\nThis report lists the jobs of the quarter.\nNotes\nThe results are stable. This report lists the jobs of the quarter.';
    const untranslated = withHeading;
    const excused = untranslatedSentences(withHeading, untranslated).join('').replace(/[^\p{L}]/gu, '').length;
    const latin = (untranslated.match(/[A-Za-z]/g) ?? []).length;
    expect(excused).toBeLessThanOrEqual(latin);
  });

  // A source of separate strings: a heading and three paragraphs, each ending at a full stop.
  const paragraphs = [
    'Quarterly Queue Report',
    'This report lists how the job queue behaved in the last quarter.',
    'Workers take 10 minutes per job on average.',
    'Each run started from an empty queue and a cold cache.',
  ].join('\n');

  it('passes a translated result in which exactly the reported number of strings stayed', () => {
    const mostly = [
      'Квартальний звіт',
      'Цей звіт показує, як черга завдань поводилася в останньому кварталі.',
      'Працівники витрачають у середньому 10 хвилин на завдання.',
      'Each run started from an empty queue and a cold cache.',
    ].join('\n');
    expect(scenarioShareBound(paragraphs, mostly, 1)).toBeGreaterThanOrEqual(MIN_SHARE);
    expect(keptCoversStayed(paragraphs, mostly, 1)).toBe(true);
    expect(keptCoversStayed(paragraphs, mostly, 0)).toBe(false);
  });

  it('a count of kept strings below the number of distinct strings that stayed does not cover them or excuse them', () => {
    const stayed = `Квартальний звіт\n${paragraphs.split('\n').slice(1).join('\n')}`;
    expect(untranslatedSentences(paragraphs, stayed)).toHaveLength(3);
    expect(keptCoversStayed(paragraphs, stayed, 1)).toBe(false);
    expect(keptCoversStayed(paragraphs, stayed, 3)).toBe(true);
    expect(scenarioShareBound(paragraphs, stayed, 1)).toBeLessThan(MIN_SHARE);
    expect(scenarioShareBound(paragraphs, stayed, 3)).toBeGreaterThanOrEqual(MIN_SHARE);
  });

  it('a real result in which the translator kept some sentences inside translated strings passes with the count it reported, and fails with fewer', () => {
    const realSource = [
      'Synthetic Study of Queue Latency', 'Quarterly Queue Report',
      'This report lists how the job queue behaved in the last quarter. The queue holds jobs until a', 'worker is free.',
      'The mean delay is W = L / l where L is the mean length of the queue. In 95% of the runs the', 'delay stayed below 4.5 seconds.',
      'Workers take 10 minutes per job on average. The total of 1,250,000 jobs was split into 25', 'batches of equal size.',
      'Mara Quill', 'Google Research', 'mara.quill@example.org', '',
      'Synthetic Study of Queue Latency', '2 Results',
      'A queue holds jobs until a worker is free. The mean delay is W = L / l where L is the mean',
      'length of the queue. Workers take 10 minutes per job on average. We measured 100,000', 'jobs in 3.5 days with k workers.',
      'Table 1: Delay by queue length', 'Queue length', 'Mean delay', 'Share late', '10', '0.4', '12%', '100', '1.0', '35%', '1,000', '3.5', '53%', '',
      'Synthetic Study of Queue Latency', '3 Notes',
      'The results are stable across all runs. A job that waits longer than t = 30 seconds is counted',
      'as late. Table 1 lists the measured delay for each queue length n. In 95% of the runs the',
      'delay stayed below 4.5 seconds. The checkpoints were written at 10-minute intervals and',
      'the last 5 were kept. Each run started from an empty queue and a cold cache.',
      'This report lists how the job queue behaved in the last quarter. The queue holds jobs until a', 'worker is free.',
    ].join('\n');
    // Four sentences stayed in English inside strings the translator otherwise answered in Ukrainian; two of them
    // lost a space at a wrap, and one of them stands twice because two source strings hold it.
    const realResult = [
      'Синтетична довідка про конфіденційність', 'Квартальна звітність',
      'Цей звіт списує про те, як черга роботи поводиться в останній квартал. Включає ', 'робочі місця до безкоштовного працівника.',
      'Затримка - = / де L - це загальна довжина черги. In 95%of the runs the delay ', 'stayed below 4.5 seconds.',
      'W', 'L', 'l',
      'Workers take 10 minutes per job onaverage. Сума 1,250,000 робочих місць ', 'була розщеплена на 25 пакетів рівних розмірів.',
      'Мара Кувіль', 'Google Research', 'mara.quill@example.org', '',
      'Синтетична довідка про конфіденційність', '2 Результати',
      'Включає робочі місця до безкоштовного працівника. Затримка - = / де L - це ',
      'загальна довжина черги. Workers take10 minutes per job on average. Ми ', 'вимірювали 100 000 робочих місць в 3,5 дні з кулачками.',
      'W', 'L', 'l', 'Таблиця 1: Прокладка по довжині черги', 'Довжина ключа', 'Затримка ', 'меанів', 'Поділитися',
      '10', '0.4', '12%', '100', '1.0', '35%', '1,000', '3.5', '53%', '',
      'Синтетична довідка про конфіденційність', '3 ', 'Примітки',
      'Результати стабільні по всьому ходу. Робота, яка очікує більше, ніж = 30секунди, підраховується ',
      'як пізно. Таблиця 1 списує вимірювані затримки за кожну довжину ч. н. У 95% випадків затри',
      'мка триває нижче 4,5 секунд. The checkpoints were written at 10-minute intervals and the last 5 were ',
      'kept. Кожна черга стартувала з порожньої черги і холодного кешу.', 't',
      'Цей звіт списує про те, як черга роботи поводиться в останній квартал. Включає ', 'робочі місця до безкоштовного працівника.',
    ].join('\n');
    const names = ['Mara Quill', 'Google Research'];
    expect(untranslatedSentences(realSource, realResult)).toEqual([
      'In 95% of the runs the delay stayed below 4.5 seconds.',
      'Workers take 10 minutes per job on average.',
      'Workers take 10 minutes per job on average.',
      'The checkpoints were written at 10-minute intervals and the last 5 were kept.',
    ]);
    // The product reported 6 kept strings for this result.
    expect(shareWithAllowance(realSource, realResult, 6, names)).toBeGreaterThanOrEqual(MIN_SHARE);
    expect(keptCoversStayed(realSource, realResult, 6)).toBe(true);
    // Fewer reported strings than English units: the rest is not excused.
    expect(shareWithAllowance(realSource, realResult, 1, names)).toBeLessThan(MIN_SHARE);
    expect(keptCoversStayed(realSource, realResult, 3)).toBe(false);
  });

  it('a paragraph of several sentences is one string for the count', () => {
    const one = 'This report lists the jobs of the quarter. The queue holds jobs until a worker is free.';
    expect(untranslatedSentences(one, one)).toEqual([one]);
    expect(keptCoversStayed(one, one, 1)).toBe(true);
  });

  it('a heading without a full stop is not glued onto the sentence below it', () => {
    const sentences = untranslatedSentences('Queue Report\nThis report lists the jobs of the quarter.\nNotes\nThe results are stable.', 'Queue Report This report lists the jobs of the quarter. Notes The results are stable.');
    expect(sentences).toEqual(['This report lists the jobs of the quarter.', 'The results are stable.']);
  });
});

const MIN_SHARE = 0.97;
