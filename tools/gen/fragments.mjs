export const MARKER = ['TODO(', 'placeholder)'].join('');

export const KINDS = [
  {
    name: 'decisions',
    rootFile: 'DECISIONS.md',
    dir: 'docs/decisions',
    sections: [
      'Who this is for',
      'Trade-offs taken knowingly',
      'What was cut or left outside',
      'Numbers',
      'Risks that remain',
      'Where the work stopped',
      'With three more weeks',
    ],
  },
  {
    name: 'prompts',
    rootFile: 'PROMPTS.md',
    dir: 'docs/prompts',
    sections: [
      'Setup',
      'What I delegated',
      'What I decided myself',
      'What I wrote myself',
      'Where I overruled the AI',
      'Where the AI overruled itself or was corrected by evidence',
      'Failures worth recording',
    ],
  },
];

export function parseFragment(text) {
  const lines = text.split('\n');
  const blank = lines.findIndex((l) => l.replace(/\r$/, '') === '');
  const header = (blank === -1 ? lines : lines.slice(0, blank)).map((l) => l.replace(/\r$/, ''));
  const seen = new Set();
  let section = null;
  let replaces = null;
  for (const [i, line] of header.entries()) {
    const m = /^([a-z]+): (.+)$/.exec(line);
    if (!m && i === 0)
      return { error: 'first line must be "section: <heading>" or "section: none"' };
    if (!m) return { error: 'header line is not "key: value"' };
    const key = m[1];
    if (key !== 'section' && key !== 'replaces') return { error: `unknown header key "${key}"` };
    if (i === 0 && key !== 'section')
      return { error: 'first line must be "section: <heading>" or "section: none"' };
    if (seen.has(key)) return { error: `duplicate header key "${key}"` };
    seen.add(key);
    if (key === 'section') section = m[2];
    else replaces = m[2];
  }
  if (section === null)
    return { error: 'first line must be "section: <heading>" or "section: none"' };
  if (replaces !== null && section === 'none')
    return { error: '"replaces" cannot be combined with "section: none"' };
  const body =
    blank === -1
      ? ''
      : lines
          .slice(blank + 1)
          .join('\n')
          .replace(/^(\r?\n)+/, '')
          .trimEnd();
  return { section, replaces, body };
}

export function headings(text) {
  const fence = '`'.repeat(3);
  const out = [];
  let inFence = false;
  let pos = 0;
  while (pos < text.length) {
    const nl = text.indexOf('\n', pos);
    const end = nl === -1 ? text.length : nl + 1;
    const line = text.slice(pos, nl === -1 ? end : nl).replace(/\r$/, '');
    if (line.startsWith(fence) || line.startsWith('~~~')) inFence = !inFence;
    else if (!inFence) {
      const m = /^(#{1,6}) (.+)$/.exec(line);
      if (m) out.push({ level: m[1].length, text: m[2].trim(), start: pos, end });
    }
    pos = end;
  }
  return out;
}

export function assemble(kind, base, fragments) {
  let text = base;
  const errors = [];
  for (const { path, text: src } of fragments) {
    const fail = (msg) => errors.push(`${path}: ${msg}`);
    const p = parseFragment(src);
    if (p.error) {
      fail(p.error);
      continue;
    }
    const { section, replaces, body } = p;
    if (section === 'none') continue;
    if (!kind.sections.includes(section)) {
      fail(`unknown section "${section}"`);
      continue;
    }
    const hs = headings(text);
    const at = hs.findIndex((h) => h.level === 2 && h.text === section);
    if (at === -1) {
      fail(`section "${section}" is not in the base`);
      continue;
    }
    const next2 = hs.slice(at + 1).find((h) => h.level === 2);
    const secStart = hs[at].start;
    const secEnd = next2 ? next2.start : text.length;
    if (headings(body).some((h) => h.level <= 2)) {
      fail('a fragment may not hold a heading of level 1 or 2');
      continue;
    }
    if (replaces === null) {
      const before = text.slice(0, secEnd).replace(/\n*$/, '\n\n');
      const after = text.slice(secEnd);
      text = before + body + (after ? '\n\n' + after : '\n');
      continue;
    }
    const inside = hs.filter((h) => h.start >= secStart && h.start < secEnd && h.text === replaces);
    if (inside.length !== 1) {
      fail(
        inside.length
          ? `heading "${replaces}" in section "${section}" is ambiguous`
          : `no heading "${replaces}" in section "${section}"`,
      );
      continue;
    }
    const h = inside[0];
    const nextH = hs[hs.indexOf(h) + 1];
    const regionEnd = nextH ? nextH.start : text.length;
    const hits = [];
    for (let pos = h.end; pos < regionEnd;) {
      const nl = text.indexOf('\n', pos);
      const lineEnd = nl === -1 || nl > regionEnd ? regionEnd : nl;
      if (text.slice(pos, lineEnd).includes(MARKER)) hits.push([pos, lineEnd]);
      pos = lineEnd + 1;
    }
    if (hits.length !== 1) {
      fail(
        hits.length
          ? `more than one paragraph with the marker under "${replaces}"`
          : `no paragraph with the marker under "${replaces}"`,
      );
      continue;
    }
    text = text.slice(0, hits[0][0]) + body + text.slice(hits[0][1]);
  }
  return { text, errors };
}
