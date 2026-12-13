/** The most kept strings a PDF job lists; the rest are counted as omitted. */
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
 * What a PDF run reports about the strings it kept in the source language. `count` is the number of distinct kept
 * strings; it is always `items.length + omitted`, because both are taken from the one list here: the first
 * `KEPT_LIST_MAX_ITEMS` strings are listed, every string past the cap is counted in `omitted` and not listed.
 */
export interface KeptReport {
  readonly count: number;
  readonly items: readonly KeptItem[];
  readonly omitted: number;
}

/**
 * The text as a Postgres jsonb value or text column can hold it: both refuse the NUL character (U+0000), and jsonb a
 * lone UTF-16 surrogate, which a broken font map of a PDF can give. Each of them becomes U+FFFD, the replacement
 * character; nothing else changes. Every string of the PDF path that is stored goes through it.
 */
export function storableText(text: string): string {
  return text.replace(/\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '�');
}

/**
 * The report of the strings a run kept, in the order the engine first asked for them. Count and list cannot diverge.
 * The listed text is the source text of each string as jsonb can store it (see `storableText`): a NUL character or a
 * lone surrogate is shown as U+FFFD, so a kept string can never make the final write of the run fail.
 */
export function keptReport(retained: Iterable<string>): KeptReport {
  const all = [...retained];
  const items = all.slice(0, KEPT_LIST_MAX_ITEMS).map((raw): KeptItem => {
    const text = storableText(raw);
    const points = Array.from(text);
    return points.length > KEPT_TEXT_MAX_CHARS
      ? { text: points.slice(0, KEPT_TEXT_MAX_CHARS).join(''), truncated: true }
      : { text, truncated: false };
  });
  const omitted = all.length - items.length;
  return { count: items.length + omitted, items, omitted };
}
