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
  let marker = null;
  for (const [i, line] of header.entries()) {
    const m = /^([a-z]+): (.+)$/.exec(line);
    if (!m && i === 0)
      return { error: 'first line must be "section: <heading>" or "section: none"' };
    if (!m) return { error: 'header line is not "key: value"' };
    const key = m[1];
    if (!['section', 'replaces', 'marker'].includes(key))
      return { error: `unknown header key "${key}"` };
    if (i === 0 && key !== 'section')
      return { error: 'first line must be "section: <heading>" or "section: none"' };
    if (seen.has(key)) return { error: `duplicate header key "${key}"` };
    seen.add(key);
    if (key === 'section') section = m[2];
    else if (key === 'replaces') replaces = m[2];
    else marker = m[2];
  }
  if (marker !== null && replaces === null) return { error: '"marker" needs "replaces"' };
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
  return { section, replaces, marker, body };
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

export function lostLines(expected, text) {
  const counts = new Map();
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  const lost = [];
  for (const raw of expected) {
    if (raw.trim() === '') continue;
    const line = raw.replace(/\r$/, '');
    const n = counts.get(line) ?? 0;
    if (n > 0) counts.set(line, n - 1);
    else lost.push(raw);
  }
  return lost;
}

export function assemble(kind, base, fragments) {
  let text = base;
  const errors = [];
  const expected = base.split('\n');
  for (const { path, text: src } of fragments) {
    const fail = (msg) => errors.push(`${path}: ${msg}`);
    const p = parseFragment(src);
    if (p.error) {
      fail(p.error);
      continue;
    }
    const { section, replaces, marker, body } = p;
    if (section === 'none') continue;
    const hs = headings(text);
    if (!kind.sections.includes(section) && !hs.some((h) => h.level === 1 && h.text === section)) {
      fail(`unknown section "${section}"`);
      continue;
    }
    let at = hs.findIndex((h) => h.level === 2 && h.text === section);
    if (at === -1) at = hs.findIndex((h) => h.level === 1 && h.text === section);
    if (at === -1) {
      fail(`section "${section}" is not in the base`);
      continue;
    }
    if (hs[at].level === 1 && replaces === null) {
      fail('a fragment cannot be appended under the title; use "replaces"');
      continue;
    }
    const next2 = hs.slice(at + 1).find((h) => h.level <= hs[at].level);
    const secStart = hs[at].start;
    const secEnd = next2 ? next2.start : text.length;
    const bh = headings(body);
    if (bh.some((h) => h.level <= 2)) {
      fail('a fragment may not hold a heading of level 1 or 2');
      continue;
    }
    if (replaces === null) {
      if (bh.length === 0 || bh[0].start !== 0) {
        fail('a fragment appended to a section must start with a heading of level 3 or more');
        continue;
      }
      const before = text.slice(0, secEnd).replace(/\n*$/, '\n\n');
      const after = text.slice(secEnd);
      text = before + body + (after ? '\n\n' + after : '\n');
      expected.push(...body.split('\n'));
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
    if (hits.length === 0) {
      fail(`no paragraph with the marker under "${replaces}"`);
      continue;
    }
    let pick = hits[0];
    if (marker !== null) {
      const found = hits.filter(([a, b]) => text.slice(a, b).includes(marker));
      if (found.length !== 1) {
        fail(
          found.length
            ? `more than one marked paragraph under "${replaces}" holds "${marker}"`
            : `no marked paragraph under "${replaces}" holds "${marker}"`,
        );
        continue;
      }
      pick = found[0];
    }
    const line = text.slice(pick[0], pick[1]);
    text = text.slice(0, pick[0]) + body + text.slice(pick[1]);
    const gone = expected.indexOf(line);
    if (gone !== -1) expected.splice(gone, 1);
    expected.push(...body.split('\n'));
  }
  const lost = lostLines(expected, text);
  for (const line of lost) {
    errors.push(
      `${kind.rootFile}: the line "${line.length > 80 ? line.slice(0, 80) + '...' : line}" was lost in assembly`,
    );
  }
  return { text, errors };
}
