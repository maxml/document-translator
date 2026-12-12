// The checks the PDF scenario applies to a translated document. They start nothing, so they run without a stack.
import {
  cyrillicLetters, cyrillicShare, emailsOf, languageNamesIn, missingEmails, missingNumbers, normalizeNumbers, numbersOf, untranslatedLines,
  untranslatedSentences,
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

  it('finds a kept sentence the engine laid out again, once for every time the translation holds it', () => {
    // The source wraps the sentence over two lines; the result wraps it elsewhere and drops the space at its wrap.
    const source = 'The mean delay is short. In 95% of the runs the delay stayed below 4.5\nseconds.\nMara Quill';
    const relaid = 'Середня затримка коротка. In 95%of the runs the delay\nstayed below 4.5 seconds.\nMara Quill';
    expect(untranslatedLines(source, relaid)).toEqual([]);
    expect(untranslatedSentences(source, relaid)).toEqual(['In 95% of the runs the delay stayed below 4.5 seconds.']);
    const twice = `${relaid}\nДругий розділ. In 95% of the runs the delay stayed below 4.5 seconds.`;
    expect(untranslatedSentences(source, twice)).toHaveLength(2);
    expect(untranslatedSentences(source, 'Середня затримка коротка. У 95% запусків затримка була нижче 4,5 секунди.')).toEqual([]);
  });
});
