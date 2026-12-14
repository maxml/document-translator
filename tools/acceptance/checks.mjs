// The checks of the acceptance run, as pure functions of the source and the downloaded result. Each returns the list of
// problems found; an empty list is a pass. Nothing here reads the network or the disk.

const CYRILLIC = /\p{Script=Cyrillic}/gu;
const cyrillicLetters = (text) => (text.match(CYRILLIC) ?? []).length;
const FENCE = /^(```|~~~)/;

/** The fenced code blocks of a Markdown text, each as the exact text from the opening to the closing fence. */
function fencedBlocks(lines) {
  const blocks = [];
  let open;
  for (const line of lines) {
    if (open === undefined && FENCE.test(line)) open = [line];
    else if (open !== undefined) {
      open.push(line);
      if (FENCE.test(line)) {
        blocks.push(open.join('\n'));
        open = undefined;
      }
    }
  }
  return blocks;
}

/** What a translation must keep, line by line: the block kind of each line outside a code fence. */
function skeleton(lines) {
  const kinds = [];
  let inFence = false;
  for (const line of lines) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      kinds.push('fence');
    } else if (inFence) kinds.push('code');
    else if (/^#{1,6}\s/.test(line)) kinds.push(`h${line.match(/^#+/)[0].length}`);
    else if (/^\s*[-*+]\s/.test(line)) kinds.push('bullet');
    else if (/^\s*\d+[.)]\s/.test(line)) kinds.push('number');
    else if (/^\s*\|.*\|\s*$/.test(line)) kinds.push(/^\s*\|[\s:|-]+\|\s*$/.test(line) ? 'table-rule' : 'table-row');
    else if (/^>/.test(line)) kinds.push('quote');
    else kinds.push(line.trim() === '' ? 'blank' : 'text');
  }
  return kinds;
}

const linkTargets = (text) => [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]).sort();

/** Markdown: the structure of the source is kept and the prose is translated into a Cyrillic-script language. */
export function checkMarkdown(source, result) {
  const problems = [];
  const a = source.split('\n');
  const b = result.split('\n');
  const kindsA = skeleton(a);
  const kindsB = skeleton(b);
  if (kindsA.length !== kindsB.length) problems.push(`line count ${kindsA.length} became ${kindsB.length}`);
  else {
    const at = kindsA.findIndex((kind, i) => kind !== kindsB[i]);
    if (at >= 0) problems.push(`line ${at + 1} was ${kindsA[at]} and is now ${kindsB[at]}`);
  }
  const codeA = fencedBlocks(a);
  const codeB = fencedBlocks(b);
  if (JSON.stringify(codeA) !== JSON.stringify(codeB)) problems.push('a fenced code block changed');
  if (JSON.stringify(linkTargets(source)) !== JSON.stringify(linkTargets(result))) problems.push('a link target changed');
  const proseA = a.filter((_, i) => kindsA[i] === 'text' || kindsA[i].startsWith('h') || kindsA[i] === 'bullet');
  const proseB = b.filter((_, i) => kindsB[i] === 'text' || kindsB[i].startsWith('h') || kindsB[i] === 'bullet');
  const unchanged = proseA.filter((line) => proseB.includes(line));
  if (proseA.length > 0 && unchanged.length === proseA.length) problems.push('no prose line was translated');
  if (cyrillicLetters(result) < 40) problems.push(`only ${cyrillicLetters(result)} Cyrillic letters in the result`);
  return problems;
}

/** PDF: the bytes are a PDF, the page count is the source's, the text is translated and every number is kept. */
export function checkPdf({ bytes, sourcePages, sourceText, resultPages, resultText }) {
  const problems = [];
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') problems.push('the download is not a PDF');
  if (resultPages !== sourcePages) problems.push(`page count ${sourcePages} became ${resultPages}`);
  const cyrillic = cyrillicLetters(resultText);
  if (cyrillic < 100) problems.push(`only ${cyrillic} Cyrillic letters in the text of the result`);
  // A translation writes numbers the target language's way (100,000 → 100 000, 3.5 → 3,5), so a number is
  // compared by its digits, with groups joined by a comma, a full stop or a space of any width.
  const numberPattern = /\d{1,3}(?:[,.   ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/g;
  const digits = (n) => n.replace(/\D/g, '');
  const kept = new Set((resultText.match(numberPattern) ?? []).map(digits));
  const numbers = new Set(sourceText.match(/\d[\d,.]*\d|\d/g) ?? []);
  const lost = [...numbers].filter((n) => !kept.has(digits(n)));
  if (lost.length > 0) problems.push(`numbers missing from the result: ${lost.slice(0, 8).join(' ')}`);
  return problems;
}

/** Rows of the pass or fail table. */
export function formatTable(rows) {
  const width = Math.max(8, ...rows.map((r) => r.name.length));
  const lines = [`${'document'.padEnd(width)}  result  seconds  details`];
  for (const r of rows) {
    lines.push(`${r.name.padEnd(width)}  ${r.problems.length === 0 ? 'PASS  ' : 'FAIL  '}  ${String(r.seconds).padStart(7)}  ${r.problems.join('; ')}`);
  }
  const failed = rows.filter((r) => r.problems.length > 0).length;
  lines.push(`${rows.length - failed} of ${rows.length} passed`);
  return lines.join('\n');
}
