import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkMarkdown, checkPdf, formatTable } from './checks.mjs';

const source = readFileSync(join(process.cwd(), 'tools/acceptance/corpus/guide.md'), 'utf8');

// A faithful stand-in for a translation: every prose line gets a Cyrillic sentence, every protected line is kept.
function translate(text) {
  let inFence = false;
  return text
    .split('\n')
    .map((line) => {
      if (/^```/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence || line.trim() === '' || /^\s*\|/.test(line)) return line;
      const marker = line.match(/^(#{1,6}\s|\s*[-*+]\s|\s*\d+[.)]\s)?/)[0];
      const rest = line.slice(marker.length);
      const links = [...rest.matchAll(/\[[^\]]*\]\([^)]*\)/g)].map((m) => m[0]);
      return `${marker}Переклад рядка про чергу завдань і роботу черги ${links.join(' ')}`.trimEnd();
    })
    .join('\n');
}

describe('checkMarkdown', () => {
  it('passes a translation that keeps the structure', () => {
    expect(checkMarkdown(source, translate(source))).toEqual([]);
  });

  it('fails an untranslated copy', () => {
    expect(checkMarkdown(source, source).join(' ')).toMatch(/no prose line was translated/);
  });

  it('fails a changed code block, a changed link target and a lost heading level', () => {
    const good = translate(source);
    expect(checkMarkdown(source, good.replace('--interval 5', '--interval 6')).join(' ')).toMatch(/code block changed/);
    expect(checkMarkdown(source, good.replace('example.org/alerts', 'example.org/other')).join(' ')).toMatch(/link target/);
    expect(checkMarkdown(source, good.replace(/^## /m, '# ')).join(' ')).toMatch(/was h2 and is now h1/);
  });

  it('fails a result with lines lost', () => {
    const good = translate(source).split('\n');
    expect(checkMarkdown(source, good.slice(0, -3).join('\n')).join(' ')).toMatch(/line count/);
  });
});

describe('checkPdf', () => {
  const ok = {
    bytes: Buffer.from('%PDF-1.7 ...'),
    sourcePages: 3,
    sourceText: 'The total of 1,250,000 jobs in 25 batches',
    resultPages: 3,
    resultText: `${'Звіт про чергу завдань. '.repeat(10)} 1,250,000 25`,
  };

  it('passes a valid translated PDF', () => {
    expect(checkPdf(ok)).toEqual([]);
  });

  it('fails a wrong page count, a non-PDF, an untranslated text and a lost number', () => {
    expect(checkPdf({ ...ok, resultPages: 2 }).join(' ')).toMatch(/page count 3 became 2/);
    expect(checkPdf({ ...ok, bytes: Buffer.from('<html>') }).join(' ')).toMatch(/not a PDF/);
    expect(checkPdf({ ...ok, resultText: 'The total of 1,250,000 jobs in 25 batches' }).join(' ')).toMatch(/Cyrillic/);
    expect(checkPdf({ ...ok, resultText: ok.resultText.replace('1,250,000', '') }).join(' ')).toMatch(/numbers missing/);
  });

  it('accepts a number written with the target language grouping and decimal sign', () => {
    const source = { ...ok, sourceText: 'We measured 100,000 jobs in 3.5 days; 1,000 and 25' };
    for (const written of ['100 000', '100 000', '100 000']) {
      expect(checkPdf({ ...source, resultText: `${'Звіт про чергу завдань. '.repeat(10)} ${written} 3,5 1 000 25` })).toEqual([]);
    }
    expect(checkPdf({ ...source, resultText: `${'Звіт про чергу завдань. '.repeat(10)} 100 3,5 1 000 25` }).join(' ')).toMatch(/numbers missing from the result: 100,000/);
  });
});

describe('formatTable', () => {
  it('prints one row each and the count', () => {
    const text = formatTable([
      { name: 'a.md', problems: [], seconds: 2 },
      { name: 'b.pdf', problems: ['page count 3 became 2'], seconds: 40 },
    ]);
    expect(text).toMatch(/a\.md\s+PASS/);
    expect(text).toMatch(/b\.pdf\s+FAIL.*page count 3 became 2/);
    expect(text).toMatch(/1 of 2 passed/);
  });
});
