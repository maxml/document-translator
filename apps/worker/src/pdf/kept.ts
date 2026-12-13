/** The most kept parts a PDF job lists; the rest are counted as omitted. */
export const KEPT_LIST_MAX_ITEMS = 100;
/** The most characters (code points) of one kept string the list holds; a longer string is cut and marked truncated. */
export const KEPT_TEXT_MAX_CHARS = 1000;

/** One string of the document the engine asked for and that was kept in the source language: its source text. */
export interface KeptItem {
  text: string;
  /** The text is only the first `KEPT_TEXT_MAX_CHARS` characters of the kept string. */
  truncated: boolean;
}

/**
 * What a PDF run reports about the parts it kept in the source language. `count` is the number of kept parts; it is
 * always `items.length + omitted`, because both are taken from the one list here: the first `KEPT_LIST_MAX_ITEMS` texts
 * are listed, every text past the cap and every kept part with no text to show is counted in `omitted` and not listed.
 */
export interface KeptReport {
  readonly count: number;
  readonly items: readonly KeptItem[];
  readonly omitted: number;
}

/**
 * The report of the parts a run kept, in the order the verdict lists them, plus `unnamed` kept parts that have no text
 * (a run nobody measured, a document with nothing to ask for). Count and list cannot diverge.
 */
export function keptReport(texts: Iterable<string>, unnamed = 0): KeptReport {
  const all = [...texts];
  const items = all.slice(0, KEPT_LIST_MAX_ITEMS).map((text): KeptItem => {
    const points = Array.from(text);
    return points.length > KEPT_TEXT_MAX_CHARS
      ? { text: points.slice(0, KEPT_TEXT_MAX_CHARS).join(''), truncated: true }
      : { text, truncated: false };
  });
  const omitted = all.length - items.length + Math.max(0, unnamed);
  return { count: items.length + omitted, items, omitted };
}
