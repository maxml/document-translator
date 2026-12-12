const PLACEHOLDER = /\{v\d+\}/g;
const WORD_CHARACTER = /[\p{L}\p{N}]/u;
const SPACE = /\s/;

interface Spot {
  start: number;
  end: number;
}

function spotsByName(text: string): Map<string, Spot[]> {
  const byName = new Map<string, Spot[]>();
  for (const match of text.matchAll(PLACEHOLDER)) {
    const start = match.index ?? 0;
    const list = byName.get(match[0]) ?? [];
    list.push({ start, end: start + match[0].length });
    byName.set(match[0], list);
  }
  return byName;
}

/**
 * The engine often drops the space that stands beside a placeholder (`{v1}seconds` for `{v1} seconds`). The source says
 * where the spaces are: a placeholder that had a space on one side in the source gets one on that side of the answer
 * when the character there is a letter or a digit. Nothing else is touched, and an answer whose placeholders do not
 * match the source in name and count is returned as it is (the answer check refuses it anyway).
 */
export function respace(source: string, answer: string): string {
  const fromSource = spotsByName(source);
  const fromAnswer = spotsByName(answer);
  const inserts: number[] = [];
  for (const [name, spots] of fromSource) {
    const there = fromAnswer.get(name);
    if (there === undefined || there.length !== spots.length) return answer;
    spots.forEach((spot, k) => {
      const mine = there[k] as Spot;
      const before = source[spot.start - 1];
      const after = source[spot.end];
      const beforeAnswer = answer[mine.start - 1];
      const afterAnswer = answer[mine.end];
      if (before !== undefined && SPACE.test(before) && beforeAnswer !== undefined && WORD_CHARACTER.test(beforeAnswer)) inserts.push(mine.start);
      if (after !== undefined && SPACE.test(after) && afterAnswer !== undefined && WORD_CHARACTER.test(afterAnswer)) inserts.push(mine.end);
    });
  }
  for (const name of fromAnswer.keys()) if (!fromSource.has(name)) return answer;
  let text = answer;
  for (const at of [...new Set(inserts)].sort((a, b) => b - a)) text = `${text.slice(0, at)} ${text.slice(at)}`;
  return text;
}
