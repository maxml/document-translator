import { lostNames, namesToKeep } from './names';

describe('the names an edit must keep', () => {
  it('are the capitalised words that the machine translation carried over unchanged', () => {
    expect(namesToKeep('Alice owes Bob 42 dollars today.', 'Alice schuldet Bob 42 Dollar.').sort()).toEqual(['Alice', 'Bob']);
  });

  it('leave out a capitalised word the engine translated', () => {
    expect(namesToKeep('Bread costs 4 dollars in Paris.', 'Brot kostet 4 Dollar in Paris.')).toEqual(['Paris']);
  });

  it('leave out a word that only starts a sentence when the engine handed the source back, and keep one inside it', () => {
    const source = 'Please tell Alice that Bob pays. Then Carol leaves.';
    expect(namesToKeep(source, source).sort()).toEqual(['Alice', 'Bob', 'Carol']);
  });

  it('do not count a word that starts a quoted or bracketed sentence', () => {
    for (const source of ['"Please tell Alice that Bob pays."', '(Please tell Alice that Bob pays.)', '“Please tell Alice that Bob pays.”', '> **Please** tell Alice that Bob pays.']) {
      expect(namesToKeep(source, source).sort()).toEqual(['Alice', 'Bob']);
    }
  });

  it('keep a quoted name inside a sentence, also after a colon, and still free the first word after a colon', () => {
    const quoted = 'The debtor is: "Alice", who owes Bob 42 dollars today.';
    expect(namesToKeep(quoted, quoted).sort()).toEqual(['Alice', 'Bob']);
    const note = 'Note: Please tell Alice that Bob pays.';
    expect(namesToKeep(note, note).sort()).toEqual(['Alice', 'Bob']);
  });

  it('see a lost or changed name, and match whole words only', () => {
    expect(lostNames(['Alice', 'Bob'], 'Carol schuldet Bob')).toEqual(['Alice']);
    expect(lostNames(['Al'], 'Alice schuldet')).toEqual(['Al']);
    expect(lostNames(['Alice'], 'Alice, Bob')).toEqual([]);
  });
});
