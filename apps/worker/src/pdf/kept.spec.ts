import { KEPT_LIST_MAX_ITEMS, KEPT_TEXT_MAX_CHARS, keptReport } from './kept';

const strings = (n: number): string[] => Array.from({ length: n }, (_, i) => `Kept string number ${i}.`);

describe('the report of the strings a PDF run kept in the source language', () => {
  it.each([0, 1, 6, KEPT_LIST_MAX_ITEMS - 1, KEPT_LIST_MAX_ITEMS, KEPT_LIST_MAX_ITEMS + 1, KEPT_LIST_MAX_ITEMS * 3])(
    'with %i kept strings, the count is the number kept, and every kept string is either listed with its text or counted as omitted',
    (n) => {
      const retained = new Set(strings(n));
      const report = keptReport(retained);
      expect(report.count).toBe(retained.size);
      expect(report.items.length + report.omitted).toBe(report.count);
      // The list is the kept strings themselves, in the order they were kept, up to the cap: none dropped, none added.
      expect(report.items.map((item) => item.text)).toEqual([...retained].slice(0, KEPT_LIST_MAX_ITEMS));
      expect(report.omitted).toBe(Math.max(0, n - KEPT_LIST_MAX_ITEMS));
    },
  );

  it('counts a kept part with no text to show as omitted, so the count still equals the listed items plus the omitted', () => {
    const report = keptReport(strings(KEPT_LIST_MAX_ITEMS + 2), 1);
    expect(report).toMatchObject({ count: KEPT_LIST_MAX_ITEMS + 3, omitted: 3 });
    expect(report.items).toHaveLength(KEPT_LIST_MAX_ITEMS);
    expect(keptReport([], 1)).toEqual({ count: 1, items: [], omitted: 1 });
  });

  it('cuts a string longer than the cap at a whole character and marks it, and leaves a string at the cap whole', () => {
    const atCap = 'a'.repeat(KEPT_TEXT_MAX_CHARS);
    // A letter outside the basic plane is two UTF-16 units: the cut counts characters, never splits one.
    const long = `${'b'.repeat(KEPT_TEXT_MAX_CHARS - 1)}\u{1D400}tail`;
    const report = keptReport([atCap, long]);
    expect(report.items[0]).toEqual({ text: atCap, truncated: false });
    expect(report.items[1]).toEqual({ text: `${'b'.repeat(KEPT_TEXT_MAX_CHARS - 1)}\u{1D400}`, truncated: true });
    expect(report.count).toBe(2);
  });
});
