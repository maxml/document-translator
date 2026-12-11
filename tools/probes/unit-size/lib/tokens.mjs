// Extracts numbers and identifiers from text and compares them as multisets.
const SEP = { en: [",", "\\."], de: ["\\.", ","], uk: ["[ \\u00A0\\u202F]", ","] };

function numberRegex(th, dec) {
  const n = `\\d{1,3}(?:${th}\\d{3})+(?!\\d)(?:${dec}\\d+)?|\\d+(?:${dec}\\d+)?`;
  return new RegExp(n, "gu");
}

export function extractTokens(text, lang) {
  const [th, dec] = SEP[lang] ?? SEP.en;
  const found = [];
  let masked = text;
  for (const m of text.matchAll(/[\p{L}\p{N}._-]+/gu)) {
    const raw = m[0].replace(/[._-]+$/, "");
    if (!/\p{L}/u.test(raw) || !/\p{N}/u.test(raw)) continue;
    found.push({ kind: "identifier", raw, key: raw, index: m.index });
    masked = masked.slice(0, m.index) + "\u0000".repeat(raw.length) + masked.slice(m.index + raw.length);
  }
  for (const m of masked.matchAll(numberRegex(th, dec))) {
    const key = m[0].replace(new RegExp(th, "gu"), "").replace(new RegExp(dec, "u"), ".");
    found.push({ kind: "number", raw: m[0], key, index: m.index });
  }
  found.sort((a, b) => a.index - b.index);
  return found.map(({ kind, raw, key }) => ({ kind, raw, key }));
}

export function extractDigitGroups(text) {
  const re = /(?<!\d)\d{1,3}(?:[ \u00A0\u202F]\d{3})+(?!\d)|\d+(?:[.,\u00A0\u202F]\d+)*/gu;
  return [...text.matchAll(re)].map((m) => ({ kind: "digits", raw: m[0], key: m[0].replace(/\D/gu, "") }));
}

function leftover(a, b) {
  const counts = new Map();
  for (const t of b) counts.set(t.key, (counts.get(t.key) ?? 0) + 1);
  const rest = [];
  for (const t of a) {
    const n = counts.get(t.key) ?? 0;
    if (n > 0) counts.set(t.key, n - 1);
    else rest.push(t.key);
  }
  return rest;
}

export function compareTokens(sourceTokens, outputTokens) {
  const missing = leftover(sourceTokens, outputTokens);
  const added = leftover(outputTokens, sourceTokens);
  return { ok: missing.length === 0 && added.length === 0, missing, added };
}
