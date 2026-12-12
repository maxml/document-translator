import { describe, expect, it } from '@jest/globals';
import { createDocument } from '@document-translator/document-model';
import { AcceptedTranslation, acceptTranslation, attachAccepted, isAcceptedTranslation } from './accepted-translation';
import type { RejectionReason } from './errors';
import * as api from './index';
import { block, input, thresholds, uk } from './test-support';

function reasonOf(source: string, target: string, pair: [string, string] = ['en', 'uk'], spans: Array<{ start: number; end: number }> = []): RejectionReason | 'ok' {
  const result = acceptTranslation(input(source, target, pair, spans));
  return result.ok ? 'ok' : result.reason;
}

// Engine-like answers written by hand from the research records (engine comparison and unit-size sweep).
const SERVER = 'Set the limit to 1,250 requests per minute and open port 3000. The cache needs 512 MB.';
const SERVER_UK = uk('Vstanovit limit na 1 250 zapytiv za khvylynu i vidkrijte port 3000. Keshu potribno 512 MB.');

describe('a translation with a lost digit or a changed unit cannot be constructed', () => {
  it('accepts the faithful answer, with the convention applied', () => {
    const result = acceptTranslation(input(SERVER, SERVER_UK));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toBeInstanceOf(AcceptedTranslation);
      expect(result.value.text).toBe(SERVER_UK);
    }
  });

  it.each([
    ['a lost digit (OPUS-MT dropped the 1 of 1,250)', SERVER, uk('Vstanovit limit na 250 zapytiv za khvylynu i vidkrijte port 3000. Keshu potribno 512 MB.'), 'numbers_changed'],
    ['a changed digit (4687 became 46687)', uk('Znachennya 4687 zberezheno.'), 'The value 46687 was saved.', 'numbers_changed', ['uk', 'en']],
    ['an added number', SERVER, uk('Vstanovit limit na 1 250 zapytiv za khvylynu i vidkrijte port 3000 ta 3001. Keshu potribno 512 MB.'), 'numbers_changed'],
    ['a changed unit (512 MB became 512 Mb)', SERVER, SERVER_UK.replace('512 MB', '512 Mb'), 'units_changed'],
    ['an added unit', 'The cache needs 512 of memory.', uk('Keshu potribno 512 ') + 'MB' + uk(' pamyati.'), 'units_changed'],
    ['a changed URL', 'See https://example.org/docs/a for details.', uk('Dyvitsya ') + 'https://example.org/doc/a' + uk(' dlya podrobyts.'), 'urls_changed'],
    ['a dropped URL', 'See https://example.org/docs/a for details.', uk('Dyvitsya dokumentatsiyu dlya podrobyts.'), 'urls_changed'],
    ['a translated code span', 'Run `npm install --force` first, then the tests.', uk('Spochatku zapustit') + ' `npm vstanovyty --force` ' + uk('potim testy.'), 'code_changed'],
    ['a renamed identifier', 'Use the model gpt4o_mini for this task.', uk('Vykorystajte model') + ' gpt4o_maxi ' + uk('dlya tsiyeji zadachi.'), 'identifiers_changed'],
    ['a version with a changed digit', 'Update to v3.5.5 before the release.', uk('Onovitsya do') + ' v3.55.5 ' + uk('pered relizom.'), 'identifiers_changed'],
    ['a dropped placeholder', 'Hello {name}, you have %d new messages.', uk('Vitayemo, u vas ye %d novykh povidomlen.'), 'placeholders_changed'],
    ['a dropped HTML tag', 'Click <b>Save</b> to continue the work.', uk('Natysnit Zberehty shchob prodovzhyty robotu.'), 'placeholders_changed'],
    ['an empty answer', SERVER, '   ', 'empty_output'],
    ['the source copied back', SERVER, SERVER, 'untranslated_output'],
  ] as Array<[string, string, string, RejectionReason, ...Array<[string, string]>]>)('refuses %s', (_name, source, target, reason, ...rest) => {
    expect(reasonOf(source, target, rest[0] ?? ['en', 'uk'])).toBe(reason);
  });

  it('accepts a reordered but equal multiset of tokens', () => {
    const source = 'Open https://a.example/x then https://b.example/y and use `fast` with 10 or 20 items.';
    const target = uk('Vykorystajte ') + '`fast` ' + uk('z 20 abo 10 elementamy, potim vidkrijte ') + 'https://b.example/y ' + uk('ta ') + 'https://a.example/x.';
    expect(reasonOf(source, target)).toBe('ok');
  });

  it('refuses a lost protected span the adapter marked, and accepts it when kept', () => {
    const source = 'Call the helper Foo.Bar() to start.';
    const start = source.indexOf('Foo.Bar()');
    const spans = [{ start, end: start + 'Foo.Bar()'.length }];
    expect(reasonOf(source, uk('Vykliknit pomichnyk ') + 'Foo.Bar() ' + uk('shchob pochaty.'), ['en', 'uk'], spans)).toBe('ok');
    expect(reasonOf(source, uk('Vykliknit pomichnyk ') + 'Foo.Bar ' + uk('shchob pochaty.'), ['en', 'uk'], spans)).toBe('protected_span_lost');
  });

  it('refuses broken Markdown structure markers', () => {
    const source = '## Options\n\n- first item\n- second item\n\n| Name | Value |\n|---|---|\n| a | 1 |';
    const good = uk('## Parametry\n\n- pershyj punkt\n- drugyj punkt\n\n| Nazva | Znachennya |\n|---|---|\n| a | 1 |');
    expect(reasonOf(source, good)).toBe('ok');
    expect(reasonOf(source, good.replace('## ', ''))).toBe('markdown_structure_broken');
    expect(reasonOf(source, good.replace('- ' + uk('drugyj'), uk('drugyj')))).toBe('markdown_structure_broken');
    expect(reasonOf(source, good.replace('|---|---|', ''))).toBe('markdown_structure_broken');
    expect(reasonOf(source, good.replace(' | 1 |', ' 1 |'))).toBe('markdown_structure_broken');
    expect(reasonOf('Use **bold** here and a [link](https://x.example/a) too.', uk('Use bold tut ta posylannya')+' link '+ uk('takozh.'))).not.toBe('ok');
  });

  it('never returns an accepted value for a rejected text, and the class has one door', () => {
    const rejected = acceptTranslation(input(SERVER, SERVER_UK.replace('512 MB', '512 Mb')));
    expect(rejected.ok).toBe(false);
    expect('value' in rejected).toBe(false);
    expect(() => new AcceptedTranslation(Symbol('x'), 'b1', 'uk', 'text', 'source')).toThrow(/accepted translation/i);
    expect(isAcceptedTranslation({ blockId: 'b1', language: 'uk', text: 'x', sourceText: 'x' })).toBe(false);
    expect(Object.keys(api).filter((name) => /^(create|make|build|from|unsafe)/i.test(name))).toEqual([]);
  });

  it('refuses any text built from the source by changing exactly one protected token (seeded property)', () => {
    let seed = 20261212;
    const next = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const tokens = ['4687', '1,250', '3.5', 'v2.1.0', 'gpt4o_mini', 'https://example.org/a/b', '`npm i`', '{name}', '512 MB', 'newstest2013'];
    const filler = ['Open', 'Set', 'Read', 'Check', 'Keep', 'Send'];
    let checked = 0;
    for (let n = 0; n < 200; n++) {
      const used = tokens.filter(() => next() < 0.4);
      if (used.length === 0) continue;
      const words = used.map((t) => `${filler[Math.floor(next() * filler.length)]} ${t}`);
      const source = `${words.join(', then ')} and finish the work properly.`;
      const victim = used[Math.floor(next() * used.length)]!;
      const changed = victim === '`npm i`' ? '`npm x`' : victim === '{name}' ? '{nam}' : victim === '512 MB' ? '512 Mb' : victim.slice(0, -1) + (victim.endsWith('9') ? '8' : '9');
      const target = uk('Vykonajte: ') + source.replace(victim, changed).replace('and finish the work properly.', uk('ta zavershit robotu.'));
      expect(acceptTranslation(input(source, target, ['en', 'en'])).ok).toBe(false);
      // The unchanged text is the control: it is the same text with the token kept.
      const control = uk('Vykonajte: ') + source.replace('and finish the work properly.', uk('ta zavershit robotu.'));
      expect(acceptTranslation(input(source, control, ['en', 'en'])).ok).toBe(true);
      checked++;
    }
    expect(checked).toBeGreaterThan(100);
  });

  it('keeps a known limit: a unit written out in words and a word added next to a number are not recognised', () => {
    expect(reasonOf('Open port 3000 now, please.', uk('Vidkrijte port 3000 sekund zaraz, bud laska.'))).toBe('ok');
  });
});

describe('an accepted translation is the only value the document accepts from a stage', () => {
  const document = createDocument({
    meta: { format: 'markdown', sourceLanguage: 'en' },
    blocks: [{ id: 'b1', kind: 'paragraph', text: SERVER, locator: { line: 1 } }],
  });

  it('attaches the accepted text and refuses a block whose source text changed', () => {
    const result = acceptTranslation({ block: document.blocks[0]!, sourceLanguage: 'en', language: 'uk', text: SERVER_UK, thresholds });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(attachAccepted(document, result.value).blocks[0]!.translations.uk).toBe(SERVER_UK);
    const edited = createDocument({ meta: document.meta, blocks: [{ id: 'b1', kind: 'paragraph', text: SERVER + ' Extra.', locator: { line: 1 } }] });
    expect(() => attachAccepted(edited, result.value)).toThrow(/different source|source text/i);
    expect(() => attachAccepted(document, { blockId: 'b1', language: 'uk', text: 'x', sourceText: SERVER } as AcceptedTranslation)).toThrow(/not an accepted translation/i);
  });

  it('refuses a code block and a language that is not a code', () => {
    expect(() => acceptTranslation({ block: { ...block('x'), translatable: false }, language: 'uk', text: 'y' })).toThrow();
    expect(() => acceptTranslation({ block: block('x'), language: '!!', text: 'y' })).toThrow(/language/i);
  });
});
